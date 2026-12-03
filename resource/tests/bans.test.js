'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { BanService, fakeDb, protocol } = require('./helpers');

test('findActive yalnız dolu kimliklerle parametreli sorgu kurar', async () => {
    const db = fakeDb();
    const svc = new BanService(db);
    assert.equal(await svc.findActive({}), null);
    assert.equal(db.calls.length, 0);
    await svc.findActive({ discordId: "1' OR '1'='1", hwidHash: '' });
    assert.equal(db.calls.length, 1);
    assert.ok(!db.calls[0].sql.includes("OR '1'='1"), 'girdi SQL metnine girmemeli');
    assert.deepEqual(db.calls[0].params, ["1' OR '1'='1"]);
});

test('create AU tablosuna ve qbx bans tablosuna (IP\'siz, kalıcı) yazar', async () => {
    const db = fakeDb();
    const svc = new BanService(db, { generateCode: () => 'AU-0000-0001' });
    const res = await svc.create({
        discordId: '123456789012345678',
        discordName: 'oyuncu',
        license: 'license:a',
        license2: 'license2:b',
        hwidHash: 'h'.repeat(64),
        findings: [{ kind: 'process', name: 'cheat.exe' }],
        screenshotFile: 'f.jpg',
        playerName: 'Oyuncu',
    });
    assert.equal(res.banCode, 'AU-0000-0001');
    const [au, qbx] = db.calls;
    assert.match(au.sql, /^INSERT INTO au_launcher_bans/);
    assert.match(qbx.sql, /^INSERT INTO bans .*NULL/);
    assert.deepEqual(qbx.params, ['Oyuncu', 'license2:b', 'discord:123456789012345678', 'AU_launcher ban kodu: AU-0000-0001', 2147483647, 'AU_launcher']);
});

test('ban kodu çakışırsa yeniden üretir', async () => {
    const db = fakeDb({ failInsertTimes: 2 });
    const svc = new BanService(db);
    const res = await svc.create({ discordId: '123456789012345678', findings: [{ kind: 'driver', name: 'x.sys' }] });
    assert.match(res.banCode, protocol.BAN_CODE_RE);
    assert.equal(db.calls.filter((c) => c.sql.startsWith('INSERT INTO au_launcher_bans')).length, 3);
});

test('DB hatası (çakışma dışı) yukarı fırlar', async () => {
    const svc = new BanService({ execute: async () => { throw new Error('bağlantı yok'); }, query: async () => [] });
    await assert.rejects(svc.create({ discordId: '1', findings: [] }), /bağlantı yok/);
});
