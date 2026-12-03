'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { screenshots, tmpDir, JPEG_1PX, PNG_1PX } = require('./helpers');

test('JPEG ve PNG doğru türle kabul edilir', () => {
    const j = screenshots.decodeScreenshot(JPEG_1PX.toString('base64'), 'jpeg');
    assert.equal(j.ok, true);
    assert.equal(j.ext, 'jpg');
    const p = screenshots.decodeScreenshot(PNG_1PX.toString('base64'), 'png');
    assert.equal(p.ok, true);
    assert.equal(p.ext, 'png');
});

test('tür uyuşmazlığı ve sahte içerik reddedilir', () => {
    assert.equal(screenshots.decodeScreenshot(JPEG_1PX.toString('base64'), 'png').ok, false);
    assert.equal(screenshots.decodeScreenshot(PNG_1PX.toString('base64'), 'gif').ok, false);
    assert.equal(screenshots.decodeScreenshot(Buffer.from('<script>alert(1)</script>').toString('base64'), 'jpeg').ok, false);
    assert.equal(screenshots.decodeScreenshot(Buffer.from('MZ\x90\x00 exe').toString('base64'), 'jpeg').ok, false);
});

test('bozuk base64 ve boyut sınırı', () => {
    assert.equal(screenshots.decodeScreenshot('', 'jpeg').error, 'no_screenshot');
    assert.equal(screenshots.decodeScreenshot(42, 'jpeg').error, 'no_screenshot');
    assert.equal(screenshots.decodeScreenshot('!!!!', 'jpeg').error, 'bad_screenshot');
    assert.equal(screenshots.decodeScreenshot('abc', 'jpeg').error, 'bad_screenshot');
    const big = Buffer.concat([JPEG_1PX.subarray(0, 3), Buffer.alloc(screenshots.MAX_BYTES)]).toString('base64');
    assert.equal(screenshots.decodeScreenshot(big, 'jpeg').error, 'screenshot_too_large');
});

test('kayıt rastgele adla, verilen klasöre yazılır', () => {
    const dir = path.join(tmpDir(), 'shots');
    const name = screenshots.saveScreenshot(dir, JPEG_1PX, 'jpg');
    assert.match(name, screenshots.FILE_RE);
    assert.deepEqual(fs.readFileSync(path.join(dir, name)), JPEG_1PX);
    const name2 = screenshots.saveScreenshot(dir, JPEG_1PX, 'jpg');
    assert.notEqual(name, name2);
});

test('safeJoin ve save: yol geçişi ve kötü uzantı reddedilir', () => {
    const dir = tmpDir();
    for (const bad of ['../x.jpg', '..\\x.jpg', `${'a'.repeat(32)}.exe`, `/etc/${'a'.repeat(32)}.jpg`, '']) {
        assert.throws(() => screenshots.safeJoin(dir, bad), undefined, bad);
    }
    assert.throws(() => screenshots.saveScreenshot(dir, JPEG_1PX, '../../evil'));
    assert.throws(() => screenshots.saveScreenshot(dir, JPEG_1PX, 'exe'));
    assert.equal(screenshots.safeJoin(dir, `${'a'.repeat(32)}.jpg`), path.join(path.resolve(dir), `${'a'.repeat(32)}.jpg`));
});

test('saklama süresi dolan dosyalar silinir, yabancı dosyalara dokunulmaz', () => {
    const dir = tmpDir();
    const oldName = screenshots.saveScreenshot(dir, JPEG_1PX, 'jpg');
    const newName = screenshots.saveScreenshot(dir, PNG_1PX, 'png');
    fs.writeFileSync(path.join(dir, 'README.txt'), 'dokunma');
    const old = new Date(Date.now() - 100 * 86400 * 1000);
    fs.utimesSync(path.join(dir, oldName), old, old);
    fs.utimesSync(path.join(dir, 'README.txt'), old, old);
    assert.deepEqual(screenshots.pruneScreenshots(dir, 90), [oldName]);
    assert.ok(fs.existsSync(path.join(dir, newName)));
    assert.ok(fs.existsSync(path.join(dir, 'README.txt')));
    assert.deepEqual(screenshots.pruneScreenshots(path.join(dir, 'yok'), 90), []);
});
