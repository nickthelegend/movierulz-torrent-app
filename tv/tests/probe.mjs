import { connect } from "./dev.mjs";
const { b, page } = await connect();
console.log(page.url());
console.log(JSON.stringify(await page.evaluate(() => window.__matinee.state()), null, 0));
console.log(await page.evaluate(() => [window.MatineeNative.torrents(), window.MatineeNative.version(), window.MatineeNative.platform(), window.MatineeNative.storage(), innerWidth, innerHeight, devicePixelRatio].join(" | ")));
b.disconnect();
