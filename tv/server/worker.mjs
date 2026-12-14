import { parentPort, workerData } from 'node:worker_threads';
import api from 'torrent-search-api';

// Run the legacy scraper in a disposable worker: some providers have no request timeout.
if (workerData.action === 'search') {
  await Promise.all(workerData.providers.map(async ({ name, category }) => {
    try {
      api.enableProvider(name);
      const results = await api.search([name], workerData.query, category, 30);
      parentPort.postMessage({ provider: name, results });
    } catch {
      parentPort.postMessage({ provider: name, results: [], error: 'Provider unavailable' });
    }
  }));
} else {
  try {
    parentPort.postMessage({ magnet: await api.getMagnet(workerData.torrent) });
  } catch {
    parentPort.postMessage({ error: 'Could not resolve this torrent’s magnet link' });
  }
}
