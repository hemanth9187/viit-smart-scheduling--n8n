/*
 * UI configuration.
 * You can EITHER edit these values here, OR leave them empty and use the
 * Settings page inside the app (values are then saved in this browser only).
 */
window.VAJRA_CONFIG = {
  // n8n Webhook node -> "Production URL", e.g. https://yourname.app.n8n.cloud/webhook/vajra-scheduler
  webhookUrl: 'https://maha872.app.n8n.cloud/webhook/vajra-scheduler',

  // Must match ACCESS_KEY in the n8n "Config" node
  accessKey: 'viit-2026-change-me',

  institute: "Vignan's Institute of Information Technology, Visakhapatnam",
  shortName: 'VIIT',

  // Generating can take 10-40 seconds (Google Sheets + solver + Gemini)
  requestTimeoutMs: 180000
};
