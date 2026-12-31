/**
 * `bun test` runs the sources without Vite, so this supplies the public web URL, which the app otherwise reads
 * from `window.location`.
 */
process.env.VITE_APP_URL ||= "http://localhost:5173";
