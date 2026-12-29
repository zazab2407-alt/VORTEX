// Upload race protection (MongoDB transactions on a replica set; isolated vortex_test_* database).
// Attaches and deletes run concurrently against the SAME database. Each test checks the final state: a reference never points at a
// missing file, a referenced file is never removed, and an interrupted removal is finished by the next run.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { setupApi } from './helpers.mjs';

let t; let config; let svc; let runInTransaction; let Product; let Upload;
const dbDescribe = process.env.MONGO_TEST_URI ? describe : describe.skip;
const FLUX_SLUG = 'flux-high-waist-leggings';

before(async () => {
  if (!process.env.MONGO_TEST_URI) return;
  t = await setupApi('uploadrace');
  ({ config } = await import('../src/config/env.js'));
  svc = await import('../src/services/imageService.js');
  ({ runInTransaction } = await import('../src/utils/transaction.js'));
  ({ Product, Upload } = await import('../src/models/index.js'));
});
after(async () => { if (t) await t.close(); });

const newUpload = () => {
  const hash = crypto.randomBytes(16).toString('hex');
  const url = `/uploads/products/${hash}.webp`;
  const dir = path.join(config.uploadsDir, 'products');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${hash}.webp`), crypto.randomBytes(64));
  return { url, file: path.join(dir, `${hash}.webp`) };
};
const attach = (url) => runInTransaction(async (session) => {
  await svc.claimUploads(session, [url]);
  await Product.updateOne({ slug: FLUX_SLUG }, { $addToSet: { images: url } }, session ? { session } : {});
});
const detach = (url) => Product.updateOne({ slug: FLUX_SLUG }, { $pull: { images: url } });
const referenced = (url) => Product.exists({ slug: FLUX_SLUG, images: url });

dbDescribe('a delete and an attach racing on the same picture never leave a reference to a missing file', () => {
  test('25 rounds, each: one delete + three attaches at once. Final state is always consistent', async () => {
    for (let round = 0; round < 25; round += 1) {
      const { url, file } = newUpload();
      const outcomes = await Promise.allSettled([
        svc.deleteUploadIfUnused(url),
        attach(url), attach(url), attach(url),
      ]);
      const attached = outcomes.slice(1).filter((o) => o.status === 'fulfilled').length;
      const refusedAttaches = outcomes.slice(1).filter((o) => o.status === 'rejected').length;
      const isRef = Boolean(await referenced(url));
      const exists = fs.existsSync(file);
      assert.equal(outcomes[0].status, 'fulfilled', `delete must not fail: ${outcomes[0].reason?.message}`);
      if (isRef) assert.equal(exists, true, `round ${round}: a referenced picture must exist`);
      if (refusedAttaches > 0 && attached === 0) assert.equal(exists, false, `round ${round}: refused attaches mean the removal went through`);
      assert.equal(await Upload.exists({ url, state: 'deleting' }), null, `round ${round}: no record left in deleting`);
      // clean up for the next round: detach and forget
      await detach(url);
      if (exists) await svc.deleteUploadIfUnused(url);
    }
  });
});

dbDescribe('a picture in use is never removed', () => {
  test('an attached picture survives a delete request, and the reference stays valid', async () => {
    const { url, file } = newUpload();
    await attach(url);
    assert.equal(await svc.deleteUploadIfUnused(url), undefined);
    assert.equal(fs.existsSync(file), true, 'still on disk');
    assert.ok(await referenced(url), 'still referenced');
    await detach(url);
    await svc.deleteUploadIfUnused(url);
    assert.equal(fs.existsSync(file), false, 'removed once nothing refers to it');
  });
});

dbDescribe('an interrupted removal is finished later, with no permanent leftovers', () => {
  test('crash after the mark (file still there): attaching is refused, and the next run removes file and record', async () => {
    const { url, file } = newUpload();
    assert.equal(await svc.markUploadForDeletion(url), 'marked');
    await assert.rejects(attach(url), /just removed|no longer available/, 'a marked picture cannot be attached');
    assert.equal(fs.existsSync(file), true, 'the crash happened before the file was removed');
    const done = await svc.completePendingUploadDeletions();
    assert.ok(done >= 1, 'the sweeper finished at least this one');
    assert.equal(fs.existsSync(file), false, 'file removed by recovery');
    assert.equal((await Upload.findOne({ url }).lean()).state, 'removed', 'the record stays as removed, so a late attach is still refused');
  });
  test('crash after the file was removed but before the record was forgotten: recovery forgets the record', async () => {
    const { url, file } = newUpload();
    await svc.markUploadForDeletion(url);
    await svc.removeUploadFile(url);
    assert.equal(fs.existsSync(file), false);
    await svc.completePendingUploadDeletions();
    assert.equal((await Upload.findOne({ url }).lean()).state, 'removed', 'kept as removed, not deleted');
    await assert.rejects(attach(url), /just removed|no longer available/, 'a late attach after the removal finished is refused');
  });
  test('recovery never removes a marked picture that something refers to', async () => {
    const { url, file } = newUpload();
    await svc.markUploadForDeletion(url);
    await Product.updateOne({ slug: FLUX_SLUG }, { $addToSet: { images: url } });
    await svc.completePendingUploadDeletions();
    assert.equal(fs.existsSync(file), true, 'a referenced file is kept');
    await detach(url);
    await svc.deleteUploadIfUnused(url);
  });
});

dbDescribe('a reference to a missing file is refused on the order path', () => {
  test('an order whose picture file is gone is refused and writes nothing', async () => {
    const { url, file } = newUpload();
    fs.unlinkSync(file);
    await assert.rejects(runInTransaction((session) => svc.claimUploads(session, [url], { requireFile: true })), /no longer available|missing/);
    assert.equal(await referenced(url), null, 'no product or order was changed');
  });
});
