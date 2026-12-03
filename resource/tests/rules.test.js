'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { rulesLib } = require('./helpers');

const rules = rulesLib.parseRules(JSON.stringify({
    processNames: ['Cheat.exe'],
    fileHashes: ['AB'.repeat(32)],
    windowTitlePatterns: ['^Evil Menu', '(?<=x)y'],
    driverNames: ['Evil.sys'],
}));

test('kurallar normalleşir ve sürüm üretir', () => {
    assert.deepEqual(rules.processNames, ['cheat.exe']);
    assert.deepEqual(rules.fileHashes, ['ab'.repeat(32)]);
    assert.deepEqual(rules.driverNames, ['evil.sys']);
    assert.match(rules.version, /^[0-9a-f]{16}$/);
    assert.notEqual(rulesLib.emptyRules().version, rules.version);
});

test('örnek kural dosyası geçerli', () => {
    const text = fs.readFileSync(path.join(__dirname, '..', 'AU_launcher', 'rules.example.json'), 'utf8');
    assert.doesNotThrow(() => rulesLib.parseRules(text));
});

test('bozuk kural dosyaları reddedilir', () => {
    const bad = [
        '[]',
        'null',
        '{"processNames":"x.exe"}',
        '{"processNames":[1]}',
        '{"processNames":["..\\\\x.exe"]}',
        '{"processNames":["a/b.exe"]}',
        '{"fileHashes":["xyz"]}',
        `{"windowTitlePatterns":["${'a'.repeat(201)}"]}`,
        JSON.stringify({ driverNames: Array(2001).fill('a.sys') }),
        '{bozuk',
    ];
    for (const b of bad) assert.throws(() => rulesLib.parseRules(b), undefined, b);
});

test('doğru bulgular kabul edilir, fazla alanlar atılır', () => {
    const out = rulesLib.validateFindings(rules, [
        { kind: 'process', ruleId: 'p:0', name: 'CHEAT.EXE', path: 'C:\\x\\CHEAT.EXE', sha256: 'cd'.repeat(32), extra: 'sil' },
        { kind: 'file', ruleId: 'h:0', name: 'y.exe', path: 'C:\\y.exe', sha256: 'ab'.repeat(32) },
        { kind: 'window', ruleId: 'w:0', title: 'Evil Menu v2' },
        { kind: 'driver', ruleId: 'd:0', name: 'evil.SYS' },
    ]);
    assert.equal(out.length, 4);
    assert.equal(out[0].extra, undefined);
});

test('kurala uymayan / sahte bulgular reddedilir', () => {
    const fake = [
        { kind: 'process', ruleId: 'p:0', name: 'notepad.exe' },
        { kind: 'process', ruleId: 'p:5', name: 'cheat.exe' },
        { kind: 'process', ruleId: 'h:0', name: 'cheat.exe' },
        { kind: 'file', ruleId: 'h:0', sha256: 'cd'.repeat(32) },
        { kind: 'file', ruleId: 'h:0', sha256: 'AB'.repeat(32) },
        { kind: 'window', ruleId: 'w:0', title: '' },
        { kind: 'window', ruleId: 'w:0' },
        { kind: 'window', ruleId: 'w:9', title: 'Evil Menu' },
        { kind: 'driver', ruleId: 'd:0', name: 'good.sys' },
        { kind: 'other', ruleId: 'p:0', name: 'cheat.exe' },
        { kind: 'process', ruleId: 'p:0', name: 'cheat.exe', path: 'x'.repeat(521) },
        { kind: 'process', ruleId: 'p:0', name: 'cheat.exe', sha256: "' OR 1=1 --" },
        { kind: 'window', ruleId: 'w:0', title: `Evil Menu${'x'.repeat(300)}` },
        null,
        'x',
    ];
    assert.deepEqual(rulesLib.validateFindings(rules, fake), []);
});

test('pencere deseni sunucuda çalıştırılmaz (ReDoS yok), index + başlık yeterli', () => {
    const evil = rulesLib.parseRules(JSON.stringify({ windowTitlePatterns: ['^(a+)+$'] }));
    const started = Date.now();
    const out = rulesLib.validateFindings(evil, [{ kind: 'window', ruleId: 'w:0', title: `${'a'.repeat(200)}!` }]);
    assert.equal(out.length, 1);
    assert.ok(Date.now() - started < 200, 'felaket regex sunucuyu kilitlememeli');
});

test('bulgu listesi sınırları', () => {
    assert.deepEqual(rulesLib.validateFindings(rules, []), []);
    assert.deepEqual(rulesLib.validateFindings(rules, 'x'), []);
    const many = Array(51).fill({ kind: 'driver', ruleId: 'd:0', name: 'evil.sys' });
    assert.deepEqual(rulesLib.validateFindings(rules, many), []);
});
