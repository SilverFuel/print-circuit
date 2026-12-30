// Only intentional, fixed messages can reach a library client. A parser or
// database exception may contain a path or a piece of a design.
export class LibraryError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}
export function requireValue(condition, message = 'Check the library fields and try again.', status) {
  if (!condition) throw new LibraryError(message, status);
}
export function validFile(condition, message = 'This file is incomplete or doesn’t match its format.') {
  requireValue(condition, message, 422);
}
export function fields(value, names) {
  requireValue(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).every(key => names.includes(key)));
}
