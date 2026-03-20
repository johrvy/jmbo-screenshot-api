require('dotenv').config();
const Stripe = require('stripe');
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);

async function setup() {
  try {
    // Create product
    const product = await stripe.products.create({
      name: 'jmbo Screenshot API',
      description: 'Fast, reliable screenshots for developers',
    });

    console.log('✓ Product created:', product.id);

    // Create prices
    const starterPrice = await stripe.prices.create({
      product: product.id,
      unit_amount: 900, // $9.00
      currency: 'usd',
      recurring: { interval: 'month' },
      nickname: 'Starter - 1,000 screenshots/month',
    });

    const proPrice = await stripe.prices.create({
      product: product.id,
      unit_amount: 2900, // $29.00
      currency: 'usd',
      recurring: { interval: 'month' },
      nickname: 'Pro - 10,000 screenshots/month',
    });

    console.log('✓ Starter price:', starterPrice.id);
    console.log('✓ Pro price:', proPrice.id);
    console.log('\nUpdate server.js with these price IDs:');
    console.log(`  starter: '${starterPrice.id}'`);
    console.log(`  pro: '${proPrice.id}'`);

  } catch (error) {
    console.error('Error:', error.message);
  }
}

setup();
