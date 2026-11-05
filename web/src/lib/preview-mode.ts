// Explicit development mode only. Normal dev and production use the real API.
export const isUIPreview = import.meta.env.DEV && import.meta.env.MODE === "ui-preview";
