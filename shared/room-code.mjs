/** @param {string} value */
export const normalizeRoomCode = (value) => value.toLowerCase().replace(/[\s-]+/g, "");
