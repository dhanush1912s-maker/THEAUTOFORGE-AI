import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import DodoPayments from 'dodopayments';
import { Webhook } from 'standardwebhooks';
import { createApp } from './server.mjs';

const secret='whsec_'+Buffer.from('test-signing-secret-for-checkout-only').toString('base64');
const sdk=new DodoPayments({bearerToken:'test-placeholder',webhookKey:secret,environment:'test_mode'});

test('checkout validates amounts, verifies signed deliveries, deduplicates, and ignores forged return parameters',async()=>{
  const db=new DatabaseSync(':memory:');let lastRequest;let serial=0;
  const client={webhooks:sdk.webhooks,checkoutSessions:{
    create:async body=>{lastRequest=body;return {session_id:'cks_'+(++serial),checkout_url:'https://test.checkout.dodopayments.com/test'};},
    retrieve:async()=>({payment_status:'processing'})
  }};
  const app=createApp({client,db,origin:'http://localhost:3000',productId:'pdt_test',secure:false});
  const server=app.listen(0);await new Promise(resolve=>server.once('listening',resolve));
  const base='http://127.0.0.1:'+server.address().port;
  const post=(body,origin='http://localhost:3000')=>fetch(base+'/api/checkout',{method:'POST',headers:{'Content-Type':'application/json',origin},body:JSON.stringify(body)});
  try{
    for(const amount of [1499,0,-1,1500.5,'2900',null,1000001]) assert.equal((await post({amount})).status,400);
    assert.equal((await post({amount:2900},'https://other.example')).status,403);
    for(const amount of [1500,2900,4900,3512]){
      assert.equal((await post({amount,product_id:'pdt_attacker'})).status,200);
      assert.deepEqual(lastRequest.product_cart,[{product_id:'pdt_test',quantity:1,amount}]);
    }
    const result=await post({amount:2900});const cookie=result.headers.get('set-cookie').split(';')[0];
    const status=()=>fetch(base+'/api/checkout/status?status=succeeded&license_key=fake',{headers:{cookie}}).then(r=>r.json());
    assert.equal((await status()).status,'pending');
    assert.equal((await fetch(base+'/api/checkout/status?payment_id=pay_fake')).status,200);
    assert.equal((await fetch(base+'/api/checkout/status?payment_id=pay_fake').then(r=>r.json())).status,'unknown');
    const payload=JSON.stringify({type:'payment.succeeded',data:{payment_id:'pay_test',checkout_session_id:'cks_5'}});
    const id='msg_test';const timestamp=new Date();const signer=new Webhook(secret);
    const headers={'Content-Type':'application/json','webhook-id':id,'webhook-timestamp':String(Math.floor(timestamp.getTime()/1000)),'webhook-signature':signer.sign(id,timestamp,payload)};
    const deliver=(body,extra={})=>fetch(base+'/api/webhooks/dodo',{method:'POST',headers:{...headers,...extra},body});
    assert.equal((await deliver(payload,{'webhook-signature':'v1,invalid'})).status,401);
    assert.equal((await deliver(payload+' ')).status,401);
    assert.equal((await deliver(payload)).status,200);
    assert.equal((await deliver(payload)).status,200);
    assert.equal(db.prepare('SELECT count(*) AS n FROM events').get().n,1);
    assert.equal((await status()).status,'succeeded');
    assert.equal((await fetch(base+'/checkout/')).status,200);
    assert.equal((await fetch(base+'/pricing/')).status,200);
    assert.equal((await fetch(base+'/.env')).status,404);
    assert.equal((await fetch(base+'/server.mjs')).status,404);
  }finally{await new Promise(resolve=>server.close(resolve));db.close();}
});
