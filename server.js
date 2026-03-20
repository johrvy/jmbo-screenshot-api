require('dotenv').config();
const express = require('express');
const { chromium } = require('playwright-core');
const Stripe = require('stripe');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');

const app = express();
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);

// Middleware
app.use(helmet());
app.use(cors());
app.use(express.json());

// Rate limiting
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 100 // limit each IP to 100 requests per windowMs
});
app.use('/api/', limiter);

// In-memory usage tracking (replace with DB later)
const usage = new Map();

// API Key validation middleware
const validateApiKey = async (req, res, next) => {
  const apiKey = req.headers['x-api-key'];
  
  if (!apiKey) {
    return res.status(401).json({ error: 'API key required' });
  }

  // Check if customer exists (simplified - would query Stripe/DB in production)
  const customerId = apiKey; // For now, API key = customer ID
  
  if (!usage.has(customerId)) {
    usage.set(customerId, { count: 0, limit: 50 }); // Free tier default
  }

  const userUsage = usage.get(customerId);
  
  if (userUsage.count >= userUsage.limit) {
    return res.status(429).json({ 
      error: 'Usage limit exceeded',
      message: 'Upgrade your plan at https://screenshot.jmbo.dev/pricing'
    });
  }

  req.customerId = customerId;
  next();
};

// Health check
app.get('/health', (req, res) => {
  res.json({ status: 'ok', service: 'jmbo-screenshot-api' });
});

// Screenshot endpoint
app.post('/api/screenshot', validateApiKey, async (req, res) => {
  const { url, fullPage = false, viewport = { width: 1280, height: 720 } } = req.body;

  if (!url) {
    return res.status(400).json({ error: 'URL is required' });
  }

  let browser;
  try {
    // Launch browser
    browser = await chromium.launch({
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox']
    });

    const page = await browser.newPage({ viewport });
    await page.goto(url, { waitUntil: 'networkidle', timeout: 30000 });

    // Take screenshot
    const screenshot = await page.screenshot({ 
      fullPage, 
      type: 'png' 
    });

    // Increment usage
    const userUsage = usage.get(req.customerId);
    userUsage.count++;
    usage.set(req.customerId, userUsage);

    // Return screenshot as base64
    res.json({
      success: true,
      image: screenshot.toString('base64'),
      usage: {
        used: userUsage.count,
        limit: userUsage.limit,
        remaining: userUsage.limit - userUsage.count
      }
    });

  } catch (error) {
    console.error('Screenshot error:', error);
    res.status(500).json({ 
      error: 'Screenshot failed', 
      message: error.message 
    });
  } finally {
    if (browser) await browser.close();
  }
});

// Create checkout session
app.post('/api/subscribe', async (req, res) => {
  const { plan } = req.body;

  const prices = {
    starter: 'price_1TCtsoP4QL1RGlq106pL8bcM',
    pro: 'price_1TCtsoP4QL1RGlq1IZP6oB0r'
  };

  try {
    const session = await stripe.checkout.sessions.create({
      mode: 'subscription',
      payment_method_types: ['card'],
      line_items: [{
        price: prices[plan],
        quantity: 1,
      }],
      success_url: `${req.headers.origin}/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${req.headers.origin}/pricing`,
    });

    res.json({ sessionId: session.id });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Product delivery helper
const nodemailer = require('nodemailer');
const transporter = nodemailer.createTransport({
  host: 'smtp.gmail.com',
  port: 587,
  secure: false,
  auth: {
    user: process.env.EMAIL_USER || 'jimbo.hrvy@gmail.com',
    pass: process.env.EMAIL_PASS || 'vyah mjcm flup orcc'
  }
});

async function deliverProduct(email, productId) {
  console.log(`📦 Delivering product ${productId} to ${email}`);
  
  // Automation Starter Pack
  if (productId === 'automation-pack') {
    await transporter.sendMail({
      from: '"Jim" <jimbo@hrvy.io>',
      to: email,
      subject: 'Your Business Automation Starter Pack',
      html: `
        <h2>Thank you for your purchase!</h2>
        <p>Your <strong>Business Automation Starter Pack</strong> is attached.</p>
        <p>Inside you'll find 10 step-by-step guides to automate:</p>
        <ul>
          <li>Email triage (5 hrs/week saved)</li>
          <li>Lead scoring (3 hrs/week)</li>
          <li>CRM updates (4 hrs/week)</li>
          <li>Support chatbots (6 hrs/week)</li>
          <li>Social media (4 hrs/week)</li>
          <li>Payment reminders (2 hrs/week)</li>
          <li>PDF data entry (6 hrs/week)</li>
          <li>Meeting scheduling (3 hrs/week)</li>
          <li>Report generation (3 hrs/week)</li>
          <li>Customer onboarding (5 hrs/week)</li>
        </ul>
        <p><strong>Total: 41+ hours saved per week</strong></p>
        <p>Questions? Just reply to this email.</p>
        <p>- Jim<br>Twitter: @Jimbo16501781</p>
      `,
      attachments: [{
        filename: 'automation-starter-pack.pdf',
        path: './automation-starter-pack.pdf' // Will copy to jmbo directory
      }]
    });
    console.log(`✅ Product delivered to ${email}`);
  }
}

// Stripe webhook handler
app.post('/webhook', express.raw({ type: 'application/json' }), async (req, res) => {
  const sig = req.headers['stripe-signature'];
  let event;

  try {
    event = stripe.webhooks.constructEvent(
      req.body,
      sig,
      process.env.STRIPE_WEBHOOK_SECRET
    );
  } catch (err) {
    return res.status(400).send(`Webhook Error: ${err.message}`);
  }

  // Handle events
  switch (event.type) {
    // Product purchases
    case 'checkout.session.completed':
      const session = event.data.object;
      const customerEmail = session.customer_email || session.customer_details?.email;
      
      if (customerEmail) {
        // Determine product from payment link
        if (session.metadata?.product === 'automation-pack' || 
            session.amount_total === 4700) { // $47 = automation pack
          await deliverProduct(customerEmail, 'automation-pack');
        }
      }
      break;

    // Subscription events
    case 'customer.subscription.created':
    case 'customer.subscription.updated':
      const subscription = event.data.object;
      const customerId = subscription.customer;
      
      // Update usage limits based on plan
      const limits = {
        'price_starter': 1000,
        'price_pro': 10000
      };
      
      const limit = limits[subscription.items.data[0].price.id] || 50;
      usage.set(customerId, { count: 0, limit });
      break;

    case 'customer.subscription.deleted':
      // Revert to free tier
      const deletedSub = event.data.object;
      usage.set(deletedSub.customer, { count: 0, limit: 50 });
      break;
  }

  res.json({ received: true });
});

// Landing page
app.get('/', (req, res) => {
  res.send(`
    <!DOCTYPE html>
    <html>
    <head>
      <title>jmbo Screenshot API</title>
      <style>
        body {
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
          max-width: 800px;
          margin: 50px auto;
          padding: 20px;
          background: #0a0a0a;
          color: #e0e0e0;
        }
        h1 { color: #667eea; }
        pre { 
          background: #1a1a1a; 
          padding: 20px; 
          border-radius: 8px;
          overflow-x: auto;
        }
        .pricing { display: flex; gap: 20px; margin: 40px 0; }
        .plan { 
          flex: 1; 
          background: #1a1a1a; 
          padding: 30px; 
          border-radius: 12px;
          border: 2px solid #333;
        }
        .plan:hover { border-color: #667eea; }
        .price { font-size: 2em; color: #667eea; margin: 20px 0; }
        button {
          background: #667eea;
          color: white;
          border: none;
          padding: 12px 24px;
          border-radius: 6px;
          cursor: pointer;
          font-size: 16px;
        }
        button:hover { background: #5568d3; }
      </style>
    </head>
    <body>
      <h1>📸 jmbo Screenshot API</h1>
      <p>Reliable, fast screenshots for developers. One API call.</p>
      
      <h2>Quick Start</h2>
      <pre>
curl -X POST https://screenshot.jmbo.dev/api/screenshot \\
  -H "X-API-Key: your_api_key" \\
  -H "Content-Type: application/json" \\
  -d '{
    "url": "https://example.com",
    "fullPage": true
  }'
      </pre>

      <h2>Pricing</h2>
      <div class="pricing">
        <div class="plan">
          <h3>Free</h3>
          <div class="price">$0</div>
          <p>50 screenshots/month</p>
          <p>Basic support</p>
          <button onclick="alert('Sign up to get API key')">Get Started</button>
        </div>
        <div class="plan">
          <h3>Starter</h3>
          <div class="price">$9</div>
          <p>1,000 screenshots/month</p>
          <p>Email support</p>
          <button onclick="subscribe('starter')">Subscribe</button>
        </div>
        <div class="plan">
          <h3>Pro</h3>
          <div class="price">$29</div>
          <p>10,000 screenshots/month</p>
          <p>Priority support</p>
          <button onclick="subscribe('pro')">Subscribe</button>
        </div>
      </div>

      <h2>Features</h2>
      <ul>
        <li>🚀 Fast: 2-5 second response times</li>
        <li>📱 Mobile & Desktop viewports</li>
        <li>🌐 Full page screenshots</li>
        <li>🔒 Secure & reliable</li>
        <li>💳 Simple usage-based pricing</li>
      </ul>

      <script>
        function subscribe(plan) {
          fetch('/api/subscribe', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ plan })
          })
          .then(r => r.json())
          .then(data => {
            // Redirect to Stripe Checkout (would need Stripe.js in production)
            alert('Checkout: ' + data.sessionId);
          });
        }
      </script>
    </body>
    </html>
  `);
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`🚀 jmbo Screenshot API running on port ${PORT}`);
  console.log(`📸 Ready to capture screenshots`);
});
