// Made-up bugs for trying the app on a site with no bug history. The first three are
// created and closed; TRY_TITLE is the "new" bug a person then files by hand.
export const SAMPLE = 'regression-radar-sample';
export const SAMPLE_BUGS = [
  { summary: 'Discount code is ignored in the checkout total for guest users', description: 'Guests enter a valid discount code and the checkout total does not change.' },
  { summary: 'Checkout total drops the discount code when the cart is refreshed', description: 'Refreshing the cart page removes the discount from the checkout total.' },
  { summary: 'Profile photo upload times out on slow connections', description: 'Uploading a large photo over 3G never finishes.' }
];
export const TRY_TITLE = 'Checkout total ignores the discount code again after the cart update';
