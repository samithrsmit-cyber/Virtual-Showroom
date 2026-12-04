import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const isValidId = (id) => typeof id === 'string' && ID_RE.test(id);

// Small JSON-file store. Fine for a single-instance first cut; swap for a DB later.
export async function createStore(dataDir) {
  const photosDir = join(dataDir, 'photos');
  const file = join(dataDir, 'listings.json');
  await mkdir(photosDir, { recursive: true });

  let listings = {};
  try {
    listings = JSON.parse(await readFile(file, 'utf8'));
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }

  let writing = Promise.resolve();
  function persist() {
    // Serialize writes; write to a temp file then rename so a crash can't truncate the data.
    writing = writing.then(async () => {
      const tmp = `${file}.${process.pid}.tmp`;
      await writeFile(tmp, JSON.stringify(listings, null, 2));
      await rename(tmp, file);
    });
    return writing;
  }

  return {
    async savePhoto(id, ext, bytes) {
      await writeFile(join(photosDir, `${id}.${ext}`), bytes, { flag: 'wx' });
    },
    async readPhoto(id, ext) {
      return readFile(join(photosDir, `${id}.${ext}`));
    },
    get(id) {
      return isValidId(id) ? listings[id] ?? null : null;
    },
    async put(listing) {
      listings[listing.id] = listing;
      await persist();
      return listing;
    },
  };
}
