const ADMIN_ROLES = new Set(['admin', 'administrator']);

function requireAdmin(request, response, next) {
  const role = String(request.header('x-user-role') || '').trim().toLowerCase();
  if (!ADMIN_ROLES.has(role)) {
    const error = new Error('Only administrators can approve, reject, or apply recovery plans.');
    error.status = 403;
    error.code = 'FORBIDDEN';
    return next(error);
  }
  return next();
}

module.exports = { requireAdmin };
