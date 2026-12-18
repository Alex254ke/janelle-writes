
const LIVE_BASE = 'https://pay.pesapal.com/v3';
const SANDBOX_BASE = 'https://cybqa.pesapal.com/pesapalv3';

const json = (status, data) => new Response(JSON.stringify(data, null, 2), {
  status,
  headers: { 'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store' }
});

const baseUrl = () => (process.env.PESAPAL_BASE_URL || ((process.env.PESAPAL_ENV || '').toLowerCase() === 'sandbox' ? SANDBOX_BASE : LIVE_BASE)).replace(/\/$/, '');

function origin(request) {
  const configured = process.env.SITE_URL || process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL;
  if (configured) return (configured.startsWith('http') ? configured : `https://${configured}`).replace(/\/$/, '');
  return new URL(request.url).origin.replace(/\/$/, '');
}

async function pesapal(path, options = {}) {
  const r = await fetch(`${baseUrl()}${path}`, {
    ...options,
    headers: { Accept:'application/json', 'Content-Type':'application/json', ...(options.headers || {}) }
  });
  const raw = await r.text();
  let data = {};
  try { data = raw ? JSON.parse(raw) : {}; } catch { data = { raw }; }
  if (!r.ok || data?.error?.code || typeof data?.error === 'string' && data.error) {
    const e = new Error(data?.error?.message || data?.message || data?.error || data?.raw || `Pesapal HTTP ${r.status}`);
    e.status = r.status; e.data = data; throw e;
  }
  return data;
}

async function token() {
  const consumer_key = process.env.PESAPAL_CONSUMER_KEY;
  const consumer_secret = process.env.PESAPAL_CONSUMER_SECRET;
  if (!consumer_key || !consumer_secret) throw new Error('Missing PESAPAL_CONSUMER_KEY or PESAPAL_CONSUMER_SECRET in Vercel.');
  const data = await pesapal('/api/Auth/RequestToken', { method:'POST', body: JSON.stringify({ consumer_key, consumer_secret }) });
  if (!data.token) throw new Error('Pesapal did not return token. Check keys and PESAPAL_ENV.');
  return data.token;
}

async function ensureIpn(request, bearer) {
  if (process.env.PESAPAL_IPN_ID) return { ipn_id: process.env.PESAPAL_IPN_ID, reused: true };
  const ipnUrl = process.env.PESAPAL_IPN_URL || `${origin(request)}/api/pesapal-ipn`;
  if (!/^https:\/\//i.test(ipnUrl)) throw new Error('PESAPAL_IPN_URL must be a public HTTPS URL.');
  const data = await pesapal('/api/URLSetup/RegisterIPN', {
    method:'POST',
    headers:{ Authorization:`Bearer ${bearer}` },
    body: JSON.stringify({ url: ipnUrl, ipn_notification_type: process.env.PESAPAL_IPN_TYPE || 'GET' })
  });
  if (!data.ipn_id) throw new Error('Pesapal did not return ipn_id.');
  return data;
}

const safeRef = ref => String(ref || `JW-${Date.now()}`).replace(/[^A-Za-z0-9._:-]/g, '-').slice(0, 50);
function names(name='') {
  const p = String(name || '').trim().split(/\s+/).filter(Boolean);
  return { first_name:p[0] || 'Janelle', last_name:p.slice(1).join(' ') || 'Writes' };
}
function cleanPhone(phone='') {
  let raw = String(phone).trim().replace(/[^\d+]/g, '');
  if (raw.startsWith('+')) return raw;
  if (raw.startsWith('254')) return '+' + raw;
  return raw;
}

async function submitOrder(request, payload) {
  const bearer = await token();
  const ipn = await ensureIpn(request, bearer);
  const amount = Number(payload.amount);
  if (!amount || amount < 1) throw new Error('Invalid amount.');
  const n = names(payload.name || payload.email);
  const merchantReference = safeRef(payload.merchantReference);
  const body = {
    id: merchantReference,
    currency: payload.currency || 'KES',
    amount,
    description: String(payload.description || `Janelle Writes wallet top-up`).slice(0, 100),
    callback_url: `https://www.janellewrites.it.com/api/pesapal-return?ref=${encodeURIComponent(merchantReference)}`,
    notification_id: ipn.ipn_id,
    branch: 'Janelle Writes',
    billing_address: {
      email_address: payload.email || 'support@janellewrites.it.com',
      phone_number: cleanPhone(payload.phone),
      country_code: payload.countryCode || 'KE',
      first_name: n.first_name,
      last_name: n.last_name,
      line_1: 'Janelle Writes',
      line_2: '',
      city: 'Nairobi',
      state: '',
      postal_code: '',
      zip_code: ''
    }
  };
  const data = await pesapal('/api/Transactions/SubmitOrderRequest', {
    method:'POST',
    headers:{ Authorization:`Bearer ${bearer}` },
    body: JSON.stringify(body)
  });
  if (!data.redirect_url) throw new Error(data.message || 'Pesapal did not return redirect_url.');
  return { ok:true, method:'checkout', merchant_reference:data.merchant_reference || merchantReference, order_tracking_id:data.order_tracking_id || '', redirect_url:data.redirect_url, ipn_id:ipn.ipn_id };
}

async function status(orderTrackingId) {
  const bearer = await token();
  if (!orderTrackingId) throw new Error('Missing OrderTrackingId.');
  return await pesapal(`/api/Transactions/GetTransactionStatus?orderTrackingId=${encodeURIComponent(orderTrackingId)}`, {
    method:'GET',
    headers:{ Authorization:`Bearer ${bearer}` }
  });
}


export {json,submitOrder};
export async function database(path, options={}) {
  const key=process.env.SUPABASE_SERVICE_ROLE_KEY;
  const base=process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!base || !key) throw Error('Database configuration unavailable');
  const res=await fetch(base.replace(/\/$/,'')+'/'+path,{
    ...options, headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json',...options.headers}
  });
  if (!res.ok) throw Error('Database request failed: '+res.status);
  const text=await res.text();
  return text ? JSON.parse(text) : null;
}
export const rest=(path,options)=>database('rest/v1/'+path,options);
export const eq=value=>encodeURIComponent('eq.'+String(value));
export async function account(request) {
  const Authorization=request.headers.get('authorization');
  if (!/^Bearer \S+$/i.test(Authorization||'')) return null;
  const user=await database('auth/v1/user',{headers:{Authorization}}).catch(()=>null);
  if (!user?.email_confirmed_at || !user.id) return null;
  const [profile]=await rest('jw_users?select=email,name,role&auth_id='+eq(user.id));
  return profile && profile.email.toLowerCase()===user.email.toLowerCase()?profile:null;
}
export function verifiedState(row, details, tracking) {
  if (!row || row.tracking!==tracking || details.merchant_reference!==row.reference ||
      row.currency!==details.currency || !Number.isFinite(Number(details.amount)) ||
      Number(details.amount)!==Number(row.amount) || !(Number(row.amount)>0)) throw Error('Mismatch');
  const description=String(details.payment_status_description).toLowerCase();
  if (Number(details.status_code)===1 && description==='completed') return 'completed';
  if (Number(details.status_code)===3 && description==='reversed') return 'reversed';
  return 'pending';
}
export async function reconcile(ref,tracking) {
  if(!ref || !tracking) throw Error('Missing reference');
  const [row]=await rest('jw_checkouts?select=reference,tracking,amount,currency&reference='+eq(ref));
  if (!row || row.tracking!==tracking) throw Error('Unknown checkout');
  const details=await status(tracking);
  let state;
  try { state=verifiedState(row,details,tracking); }
  catch {
    await rest('jw_checkouts?reference='+eq(ref)+'&state=eq.pending',{
      method:'PATCH',body:JSON.stringify({state:'review'})
    });
    return 'review';
  }
  return rest('rpc/jw_confirm_checkout',{method:'POST',body:JSON.stringify({
    p_reference:ref,p_tracking:tracking,p_amount:details.amount,p_currency:details.currency,p_status:state
  })});
}
export async function callback(request,mode) {
  const u=new URL(request.url);
  const body=request.method==='POST'?await request.json().catch(()=>({})):{};
  const tracking=u.searchParams.get('OrderTrackingId')||body.OrderTrackingId||body.orderTrackingId;
  const ref=u.searchParams.get('OrderMerchantReference')||u.searchParams.get('ref')||body.OrderMerchantReference||body.merchantReference;
  if (!tracking || !ref) return json(400,{error:'Missing checkout identifiers'});
  try {
    const result=await reconcile(ref,tracking);
    if(mode==='return') return Response.redirect('https://www.janellewrites.it.com/?checkout='+encodeURIComponent(result)+(ref.startsWith('JW-WAL-')?'#wallet':'#emp-tasks'),303);
    return json(200,{orderNotificationType:'IPNCHANGE',orderTrackingId:tracking,orderMerchantReference:ref,status:200,result});
  } catch {
    return json(503,{error:'Payment not verified. Check the transaction before retrying.'});
  }
}
