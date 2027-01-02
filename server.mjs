import express from 'express';
import { rateLimit } from 'express-rate-limit';
import DodoPayments from 'dodopayments';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export function createApp({ client, db, origin, productId, secure = true }) {
  const app = express();
  app.disable('x-powered-by');
  db.exec(`CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY, session_id TEXT UNIQUE, amount INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending', payment_id TEXT);
    CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY, type TEXT NOT NULL);`);
  app.use((req,res,next) => {
    res.set('X-Content-Type-Options','nosniff');
    res.set('Referrer-Policy','no-referrer');
    if (req.path.startsWith('/api/')) res.set('Cache-Control','no-store');
    next();
  });
  app.post('/api/webhooks/dodo', express.raw({type:'application/json',limit:'256kb'}), async (req,res) => {
    let event;
    const id = req.get('webhook-id');
    try {
      if (!id || !Buffer.isBuffer(req.body)) throw new Error();
      event = await client.webhooks.unwrap(req.body.toString('utf8'), {headers:{
        'webhook-id':id, 'webhook-signature':req.get('webhook-signature') || '',
        'webhook-timestamp':req.get('webhook-timestamp') || ''}});
    } catch { return res.status(401).json({error:'Invalid webhook signature'}); }
    try {
      db.exec('BEGIN IMMEDIATE');
      const claim = db.prepare('INSERT OR IGNORE INTO events(id,type) VALUES (?,?)').run(id,event.type);
      if (claim.changes && event.type === 'payment.succeeded' && event.data.checkout_session_id) {
        db.prepare("UPDATE orders SET status='succeeded', payment_id=? WHERE session_id=?")
          .run(event.data.payment_id,event.data.checkout_session_id);
      }
      db.exec('COMMIT');
      return res.json({received:true});
    } catch {
      db.exec('ROLLBACK');
      return res.status(500).json({error:'Webhook processing failed'});
    }
  });
  app.use('/api/', rateLimit({windowMs:60_000,limit:30,standardHeaders:'draft-8',legacyHeaders:false}));
  app.use(express.json({limit:'4kb'}));
  app.post('/api/checkout', async (req,res) => {
    if (req.get('origin') !== origin) return res.status(403).json({error:'Invalid request origin'});
    const amount = req.body?.amount;
    if (!Number.isSafeInteger(amount) || amount < 1500 || amount > 1000000)
      return res.status(400).json({error:'Choose an amount from $15 to $10,000, with at most two decimals.'});
    if (!productId) return res.status(503).json({error:'Checkout is not configured yet. Please contact support.'});
    const id = randomUUID();
    db.prepare('INSERT INTO orders(id,amount) VALUES (?,?)').run(id,amount);
    try {
      const session = await client.checkoutSessions.create({
        product_cart:[{product_id:productId,quantity:1,amount}],
        return_url:origin+'/checkout/?returned=1', cancel_url:origin+'/checkout/',
        metadata:{source:'autoforge_website',order_id:id},
        customization:{theme:'light',show_order_details:true},
        feature_flags:{allow_discount_code:false}
      });
      if (!session.checkout_url) throw new Error();
      db.prepare('UPDATE orders SET session_id=? WHERE id=?').run(session.session_id,id);
      res.cookie('af_order',id,{httpOnly:true,secure,sameSite:'lax',path:'/',maxAge:7*86400000});
      return res.json({checkoutUrl:session.checkout_url});
    } catch {
      db.prepare('DELETE FROM orders WHERE id=?').run(id);
      return res.status(502).json({error:'Unable to open checkout. Please try again shortly.'});
    }
  });
  app.get('/api/checkout/status', async (req,res) => {
    const id = (req.headers.cookie || '').split(';').map(x=>x.trim()).find(x=>x.startsWith('af_order='))?.slice(9);
    const order = id && db.prepare('SELECT * FROM orders WHERE id=?').get(id);
    if (!order?.session_id) return res.json({status:'unknown'});
    if (order.status === 'succeeded') return res.json({status:'succeeded'});
    try {
      const session = await client.checkoutSessions.retrieve(order.session_id);
      // The session comes from our HttpOnly order cookie, never from a browser payment ID.
      const status = session.payment_status;
      return res.json({status:status === 'succeeded' ? 'succeeded' :
        ['failed','cancelled','expired'].includes(status) ? 'failed' : 'pending'});
    } catch { return res.status(503).json({error:'Payment confirmation temporarily unavailable'}); }
  });
  const BLOCKED = new Set(['.env','server.mjs','package.json','package-lock.json','checkout.test.mjs','render.yaml','README.md','.gitignore','.env.example']);
  app.use((req,res,next) => {
    const name = (req.path.split('/').pop() || '').toLowerCase();
    if (BLOCKED.has(name) || req.path.includes('/node_modules/') || req.path.includes('/data/')) return res.status(404).end();
    next();
  });
  app.use(express.static(fileURLToPath(new URL('./',import.meta.url)),{extensions:['html']}));
  app.use((err,req,res,next)=>res.status(err.status === 400 ? 400 : 500).json({error:'Request could not be processed'}));
  return app;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const mode = process.env.DODO_PAYMENTS_ENVIRONMENT || 'test_mode';
  if (!['test_mode','live_mode'].includes(mode)) throw new Error('Invalid Dodo environment');
  const key = process.env.DODO_PAYMENTS_API_KEY;
  if (!key || !process.env.DODO_PAYMENTS_WEBHOOK_KEY) throw new Error('Set the Dodo API key and webhook key in server environment variables.');
  const origin = new URL(process.env.APP_URL || 'http://localhost:3000').origin;
  if (mode === 'live_mode' && !origin.startsWith('https://')) throw new Error('Live checkout requires HTTPS');
  const dataDir = process.env.DATA_DIR || './data';
  mkdirSync(dataDir,{recursive:true});
  const db = new DatabaseSync(dataDir+'/checkout.sqlite');
  db.exec('PRAGMA journal_mode=WAL;');
  const client = new DodoPayments({bearerToken:key,webhookKey:process.env.DODO_PAYMENTS_WEBHOOK_KEY,environment:mode});
  createApp({client,db,origin,productId:process.env.DODO_PRODUCT_ID,secure:origin.startsWith('https://')})
    .listen(Number(process.env.PORT || 3000),()=>console.log('AutoForge website running'));
}
