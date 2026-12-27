'use strict';

// Offline tests: a path argument must reach the API as the literal path that was typed.
// https.request is stubbed, so no network and no credentials are needed.

const EventEmitter = require('events');
const fs = require('fs');
const https = require('https');
const os = require('os');
const path = require('path');

const fsCmd = require('../src/commands/fs');
const { cmdLockLock } = require('../src/commands/lock');
const { cmdPermsGetUser, cmdPermsSetGroup } = require('../src/commands/perms');

const PARENT = '/Shared/Proj/';
const NAMES = ['#1 notes.txt', '# old', '30%DD', '50% done', 'a%20b', '%2e%2e', '.. ', ' ', 'x\\..', 'a ', 'za\u017c [1] x&y+z;=@'];

describe('path encoding', function() {
    let originalRequest;
    let originalWrite;
    let sent;
    let dir;
    let localFile;
    let csvFile;

    beforeEach(function() {
        originalRequest = https.request;
        originalWrite = process.stdout.write;
        sent = [];
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'egnyte-path-'));
        localFile = path.join(dir, 'local.txt');
        csvFile = path.join(dir, 'rows.csv');
        fs.writeFileSync(localFile, 'x');
        process.stdout.write = function() { return true; };
        https.request = function(options, callback) {
            const call = { method: options.method, path: options.path, body: '' };
            sent.push(call);
            const req = new EventEmitter();
            req.setTimeout = function() {};
            req.write = function(chunk) { call.body += chunk; };
            req.destroy = function(err) { this.emit('error', err); };
            req.end = function() {
                const res = new EventEmitter();
                res.statusCode = 200;
                res.headers = { 'content-type': 'application/json' };
                callback(res);
                res.emit('data', Buffer.from('{}'));
                res.emit('end');
            };
            return req;
        };
    });

    afterEach(function() {
        https.request = originalRequest;
        process.stdout.write = originalWrite;
        fs.rmSync(dir, { recursive: true, force: true });
    });

    function args(cmd, p, extra) {
        return Object.assign({ _: cmd.concat(p), token: 't', domain: 'https://example.egnyte.com', yes: true }, extra);
    }

    NAMES.forEach(function(name) {
        it('sends the full path for ' + JSON.stringify(name), async function() {
            const p = PARENT + name;
            await fsCmd.cmdFsDelete(args(['fs', 'delete'], p));
            await fsCmd.cmdFsGet(args(['fs', 'get'], p));
            await fsCmd.cmdFsMove(args(['fs', 'move'], p, { to: p + '.moved' }));
            await cmdPermsGetUser(args(['perms', 'get-user'], p));
            await cmdPermsSetGroup(args(['perms', 'set-group'], p, { json: '{"groups":{"G":"Viewer"}}' }));
            await cmdLockLock(args(['lock', 'lock'], p));
            await fsCmd.cmdFsUpload(args(['fs', 'upload'], p, { file: localFile }));

            expect(sent.length).toBe(7);
            sent.forEach(function(call) {
                expect(decodeURIComponent(call.path).endsWith(p)).toBe(true);
            });
            expect(sent[0].method).toBe('DELETE');
            expect(JSON.parse(sent[2].body).destination).toBe(p + '.moved');
        });
    });

    it('sends the full path for bulk rows', async function() {
        fs.writeFileSync(csvFile, 'path\n' + PARENT + '#1\n' + PARENT + '30%DD\n');
        await fsCmd.cmdFsDelete(args(['fs', 'delete'], [], { 'bulk-file-path': csvFile }));

        expect(sent.map(function(call) { return call.path; }).sort()).toEqual([
            '/pubapi/v1/fs' + PARENT + '%231',
            '/pubapi/v1/fs' + PARENT + '30%25DD',
        ]);
    });
});
