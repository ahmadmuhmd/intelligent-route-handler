// Example requests for "Test workflow", shaped exactly like the Webhook node's output.
const req = (headers, body, query = {}) => ({ json: { headers: { 'content-type': 'application/json', ...headers }, params: {}, query, body } });
return [
  req({ 'stripe-signature': 't=1,v1=abc', 'user-agent': 'Stripe/1.0' },
    { id: 'evt_1Qx', type: 'invoice.payment_failed', data: { object: { customer: 'cus_123', amount_due: 4900 } } }),
  req({ 'x-github-event': 'pull_request', 'x-github-delivery': 'd-42' },
    { action: 'opened', pull_request: { title: 'Fix login redirect', html_url: 'https://github.com/acme/app/pull/42' } }),
  req({}, { form: 'website-contact', name: 'Laura Chen', email: 'laura@northwind.com', company: 'Northwind',
    message: 'Hi, we are a 200-person logistics company evaluating invoicing tools. Could we book a demo and get Enterprise pricing?' }),
  req({}, { name: 'Omar', email: 'omar@gmail.com', subject: 'Internship 2027',
    message: 'Hello, I am a CS student and would love to apply for a summer internship. My CV is attached.' }),
  req({}, { email: 'seo@rankfast.biz', message: 'We can get you 500 backlinks and page 1 on Google in 7 days!!! Reply YES' }),
];
