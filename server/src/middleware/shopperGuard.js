import { config } from '../config/env.js';
import { User } from '../models/index.js';
import ApiError from '../utils/ApiError.js';
import asyncHandler from '../utils/asyncHandler.js';
import { ADMIN_SHOPPING_MESSAGE, isAdminShopper } from '../utils/shopperRules.js';
import { verifyToken } from '../utils/tokens.js';
import { isRevoked } from '../utils/sessionRevocation.js';

/**
 * Refuses cart quotes and order creation for admin accounts, whatever the request body says.
 * Uses the already-loaded user when an earlier middleware set it; otherwise it reads the login cookie itself.
 * Anything else (guests, customers, a broken cookie, a deactivated account) passes through unchanged, so customer
 * checkout and cart behaviour is not affected.
 */
export const blockAdminShopping = asyncHandler(async (req, _res, next) => {
  if (req.user) return isAdminShopper(req.user) ? next(ApiError.forbidden(ADMIN_SHOPPING_MESSAGE)) : next();
  const token = req.cookies?.[config.cookie.name];
  if (!token) return next();
  let payload;
  try { payload = verifyToken(token); } catch { return next(); }
  if (await isRevoked(token)) return next(); // logged out: a dead session is a guest, exactly as auth.js treats it
  const user = await User.findById(payload.sub).select('role isActive tokenVersion');
  const sessionValid = user && user.isActive && (payload.tv ?? 0) === user.tokenVersion;
  if (sessionValid && isAdminShopper(user)) return next(ApiError.forbidden(ADMIN_SHOPPING_MESSAGE));
  next();
});
