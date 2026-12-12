// One place that decides where the locally hosted catalogue photos live. Used by the seed catalogue and the tests, so they can
// never disagree. Files live in client/public/images/ and are served by the storefront itself at /images/...
export const categoryImagePath = (slug) => `/images/categories/${slug}.webp`;
/** Demo product photos: one per product, named after the product slug. Replace them from the admin product form. */
export const demoProductImagePath = (slug) => `/images/products/demo/${slug}.webp`;
/** Clean generated placeholder shown when a product or category has no photo. Never a stock photo. */
export const PLACEHOLDER_IMAGE = '/images/products/placeholder.webp';
/** The only local image paths the API accepts (see validators/imageUrl.js). */
export const LOCAL_IMAGE = /^\/images\/(products\/demo\/[a-z0-9-]+|products\/placeholder|categories\/[a-z0-9-]+|site\/[a-z0-9-]+)\.webp$/;
