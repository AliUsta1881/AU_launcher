'use strict';
// Discord OAuth2 kod takası ve kullanıcı bilgisi. Yalnız Node yerleşik https modülü (FXServer'ın Node sürümüyle uyumlu).
const https = require('https');
const { URLSearchParams } = require('url');

const API_HOST = 'discord.com';
const TIMEOUT_MS = 10000;
const MAX_RESPONSE_BYTES = 64 * 1024;

function request({ method, path, headers, body }) {
    return new Promise((resolve, reject) => {
        const req = https.request({ host: API_HOST, port: 443, method, path, headers, timeout: TIMEOUT_MS }, (res) => {
            const chunks = [];
            let size = 0;
            res.on('data', (chunk) => {
                size += chunk.length;
                if (size > MAX_RESPONSE_BYTES) {
                    req.destroy(new Error('discord: yanıt çok büyük'));
                    return;
                }
                chunks.push(chunk);
            });
            res.on('end', () => {
                const text = Buffer.concat(chunks).toString('utf8');
                let json = null;
                try {
                    json = JSON.parse(text);
                } catch {
                    json = null;
                }
                resolve({ status: res.statusCode || 0, json });
            });
        });
        req.on('timeout', () => req.destroy(new Error('discord: zaman aşımı')));
        req.on('error', reject);
        if (body) req.write(body);
        req.end();
    });
}

/**
 * @returns {Promise<{ id: string, username: string } | null>} kod geçersizse null
 */
async function exchangeCode({ clientId, clientSecret, code, codeVerifier, redirectUri }) {
    const form = new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri,
        code_verifier: codeVerifier,
    }).toString();
    const basic = Buffer.from(`${encodeURIComponent(clientId)}:${encodeURIComponent(clientSecret)}`).toString('base64');
    const token = await request({
        method: 'POST',
        path: '/api/v10/oauth2/token',
        headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'Content-Length': Buffer.byteLength(form),
            Authorization: `Basic ${basic}`,
        },
        body: form,
    });
    if (token.status !== 200 || !token.json || typeof token.json.access_token !== 'string') return null;
    const scopes = String(token.json.scope || '').split(' ');
    if (!scopes.includes('identify')) return null;

    const me = await request({
        method: 'GET',
        path: '/api/v10/users/@me',
        headers: { Authorization: `Bearer ${token.json.access_token}` },
    });
    if (me.status !== 200 || !me.json || typeof me.json.id !== 'string') return null;
    return { id: me.json.id, username: typeof me.json.username === 'string' ? me.json.username.slice(0, 64) : '' };
}

module.exports = { exchangeCode };
