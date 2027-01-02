(() => {
  const form=document.getElementById('checkout-form'), pay=document.getElementById('pay');
  const message=document.getElementById('message'), custom=document.getElementById('custom-amount');
  const params=new URLSearchParams(location.search);
  const incoming=params.get('amount');
  if(incoming && /^\d+(\.\d{1,2})?$/.test(incoming) && Number(incoming)>=15 && Number(incoming)<=10000){
    const preset=[...form.elements.amount].find(r=>r.value===incoming);
    if(preset) preset.checked=true;
    else {form.querySelector('[value="custom"]').checked=true;custom.value=incoming;}
  }
  function cents(){
    const value=form.elements.amount.value==='custom' ? custom.value : form.elements.amount.value;
    if(!/^\d+(\.\d{1,2})?$/.test(value)) return NaN;
    return Math.round(Number(value)*100);
  }
  function render(){
    const isCustom=form.elements.amount.value==='custom';
    document.getElementById('custom-wrap').hidden=!isCustom;custom.required=isCustom;custom.disabled=!isCustom;
    const amount=cents();document.getElementById('total').textContent=Number.isFinite(amount) ? new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(amount/100) : '—';
  }
  form.addEventListener('input',render);render();
  form.addEventListener('submit',async(e)=>{
    e.preventDefault();const amount=cents();
    if(!Number.isSafeInteger(amount)||amount<1500||amount>1000000){message.textContent='Choose $15 to $10,000, with at most two decimal places.';return;}
    pay.disabled=true;message.textContent='Opening secure checkout…';
    try{
      const response=await fetch('/api/checkout',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({amount})});
      const data=await response.json();if(!response.ok) throw new Error(data.error || 'Unable to open checkout.');
      const url=new URL(data.checkoutUrl);
      if(url.protocol!=='https:' || !['checkout.dodopayments.com','test.checkout.dodopayments.com'].includes(url.hostname)) throw new Error('Unexpected checkout address. Please contact support.');
      location.assign(url.href);
    }catch(error){message.textContent=error instanceof SyntaxError ? 'Checkout server is unavailable. Please contact support.' : error.message;pay.disabled=false;}
  });
  if(params.has('returned')){
    // Query parameters never prove payment or provide a trusted license key.
    history.replaceState(null,'',location.pathname);
    pay.disabled=true;message.textContent='Confirming your payment…';
    let tries=0;
    async function check(){
      try{
        const response=await fetch('/api/checkout/status');if(!response.ok) throw new Error();
        const data=await response.json();
        if(data.status==='succeeded'){form.hidden=true;document.getElementById('confirmed').hidden=false;return;}
        if(data.status==='failed'){message.textContent='Payment did not complete. You can try again.';pay.disabled=false;return;}
        if(data.status==='unknown'){message.textContent='We could not find this checkout in this browser. Check your email, or contact support.';pay.disabled=false;return;}
      }catch{message.textContent='Confirmation is taking longer than expected. Checking again…';}
      if(++tries<20)setTimeout(check,3000);
      else {message.textContent='Payment is still being confirmed. Check your email before making another payment. Contact support if you need help.';}
    }
    check();
  }
})();
