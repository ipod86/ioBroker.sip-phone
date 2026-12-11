'use strict';

// A small SIP registrar and callee that behaves like the FRITZ!Box of stage 0: Digest MD5 without qop, received and
// rport in Via, 100/180/200 for an INVITE with a PCMA answer, digits by SIP INFO (application/dtmf-relay).

const dgram = require('node:dgram');
const crypto = require('node:crypto');
const sip = require('../../build/lib/sip/message');

const md5 = s => crypto.createHash('md5').update(s).digest('hex');

/**
 * @param {{ user: string, password: string, callee?: (number: string) => Record<string, any> }} opts - Account and
 *   behaviour per called number: { status?: number, digit?: string, ringMs?: number, hangupAfterMs?: number }
 */
async function startRegistrar(opts) {
    const sock = dgram.createSocket('udp4');
    await new Promise(r => sock.bind(0, '127.0.0.1', r));
    const port = sock.address().port;
    const rtp = dgram.createSocket('udp4');
    await new Promise(r => rtp.bind(0, '127.0.0.1', r));
    const state = {
        contacts: [],
        registers: 0,
        invites: [],
        acks: 0,
        byes: 0,
        cancels: 0,
        rtpPackets: 0,
        infos: [],
        dialogs: new Map(),
    };
    const nonce = crypto.randomBytes(8).toString('hex');
    let phone = null;
    rtp.on('message', (buf, rinfo) => {
        state.rtpPackets++;
        state.rtpFrom = rinfo;
    });
    const send = (text, rinfo) => sock.send(text, rinfo.port, rinfo.address);
    const respond = (req, rinfo, status, reason, headers = [], body = '') => {
        const via = req.headers.via.map(v =>
            v.includes(';rport') ? v.replace(';rport', `;received=${rinfo.address};rport=${rinfo.port}`) : v,
        );
        send(
            sip.build({
                status,
                reason,
                headers: [
                    ...via.map(v => ['Via', v]),
                    ['From', sip.first(req, 'from')],
                    ['To', sip.first(req, 'to')],
                    ['Call-ID', sip.first(req, 'call-id')],
                    ['CSeq', sip.first(req, 'cseq')],
                    ...headers,
                ],
                body,
            }),
            rinfo,
        );
    };
    const authorized = req => {
        const auth = sip.first(req, 'authorization');
        const m = /response="([0-9a-f]+)"/.exec(auth);
        const uri = /uri="([^"]+)"/.exec(auth);
        if (!m || !uri) {
            return false;
        }
        const ha1 = md5(`${opts.user}:fritz.box:${opts.password}`);
        return m[1] === md5(`${ha1}:${nonce}:${md5(`${req.method}:${uri[1]}`)}`);
    };
    const inDialog = (d, method, extra = [], body = '') => {
        d.cseq++;
        send(
            sip.build({
                method,
                uri: d.contact,
                headers: [
                    ['Via', `SIP/2.0/UDP 127.0.0.1:${port};branch=${sip.newBranch()}`],
                    ['From', d.to],
                    ['To', d.from],
                    ['Call-ID', d.callId],
                    ['CSeq', `${d.cseq} ${method}`],
                    ...extra,
                ],
                body,
            }),
            d.rinfo,
        );
    };
    sock.on('message', (buf, rinfo) => {
        const req = sip.parse(buf);
        if (!req || req.status) {
            return;
        }
        phone = rinfo;
        if (req.method === 'REGISTER') {
            state.registers++;
            if (!authorized(req)) {
                respond(req, rinfo, 401, 'Unauthorized', [
                    ['WWW-Authenticate', `Digest realm="fritz.box", nonce="${nonce}"`],
                ]);
                return;
            }
            const contact = sip.first(req, 'contact');
            const expires = Number(sip.first(req, 'expires'));
            if (contact === '*') {
                state.contacts = [];
            } else if (expires === 0) {
                state.contacts = state.contacts.filter(c => c !== contact);
            } else if (!state.contacts.includes(contact)) {
                state.contacts.push(contact);
            }
            respond(
                req,
                rinfo,
                200,
                'OK',
                state.contacts.map(c => ['Contact', `${c};expires=${expires}`]),
            );
            return;
        }
        if (req.method === 'INVITE') {
            if (!authorized(req)) {
                respond(req, rinfo, 401, 'Unauthorized', [
                    ['WWW-Authenticate', `Digest realm="fritz.box", nonce="${nonce}"`],
                ]);
                return;
            }
            const number = sip.userOf(req.uri);
            state.invites.push({ number, sdp: req.body });
            const b = (opts.callee && opts.callee(number)) || {};
            const toTag = sip.randomId(4);
            const to = `${sip.first(req, 'to')};tag=${toTag}`;
            const d = {
                callId: sip.first(req, 'call-id'),
                from: sip.first(req, 'from'),
                to: `"Kitchen" ${to}`,
                contact: sip.uriOf(sip.first(req, 'contact')),
                cseq: 100,
                rinfo,
                pending: req,
            };
            state.dialogs.set(d.callId, d);
            respond(req, rinfo, 100, 'Trying');
            setTimeout(() => {
                if (b.status && b.status >= 300) {
                    respond(req, rinfo, b.status, 'Busy Here', []);
                    return;
                }
                respond({ ...req, headers: { ...req.headers, to: [d.to] } }, rinfo, 180, 'Ringing');
                d.timer = setTimeout(() => {
                    d.pending = null;
                    const answer = `v=0\r\no=fb 1 1 IN IP4 127.0.0.1\r\ns=-\r\nc=IN IP4 127.0.0.1\r\nt=0 0\r\nm=audio ${rtp.address().port} RTP/AVP 8 101\r\na=rtpmap:8 PCMA/8000\r\na=rtpmap:101 telephone-event/8000\r\n`;
                    respond(
                        { ...req, headers: { ...req.headers, to: [d.to] } },
                        rinfo,
                        200,
                        'OK',
                        [
                            ['Contact', `<sip:${number}@127.0.0.1:${port}>`],
                            ['Content-Type', 'application/sdp'],
                        ],
                        answer,
                    );
                    if (b.digit) {
                        setTimeout(
                            () =>
                                inDialog(
                                    d,
                                    'INFO',
                                    [['Content-Type', 'application/dtmf-relay']],
                                    `Signal=${b.digit}\r\nDuration=100\r\n`,
                                ),
                            b.digitAfterMs || 1500,
                        );
                    }
                    if (b.hangupAfterMs) {
                        setTimeout(() => inDialog(d, 'BYE'), b.hangupAfterMs);
                    }
                }, b.ringMs ?? 100);
            }, 20);
            return;
        }
        if (req.method === 'CANCEL') {
            state.cancels++;
            respond(req, rinfo, 200, 'OK');
            const d = state.dialogs.get(sip.first(req, 'call-id'));
            if (d?.pending) {
                clearTimeout(d.timer);
                respond(d.pending, rinfo, 487, 'Request Terminated');
            }
            return;
        }
        if (req.method === 'ACK') {
            state.acks++;
            return;
        }
        if (req.method === 'BYE') {
            state.byes++;
            respond(req, rinfo, 200, 'OK');
            return;
        }
        if (req.method === 'INFO') {
            state.infos.push(req.body);
            respond(req, rinfo, 200, 'OK');
            return;
        }
        respond(req, rinfo, 200, 'OK');
    });
    return {
        port,
        state,
        sendOptions: () =>
            phone &&
            send(
                sip.build({
                    method: 'OPTIONS',
                    uri: 'sip:x@127.0.0.1',
                    headers: [
                        ['Via', `SIP/2.0/UDP 127.0.0.1:${port};branch=${sip.newBranch()}`],
                        ['From', '<sip:fb@127.0.0.1>;tag=1'],
                        ['To', '<sip:x@127.0.0.1>'],
                        ['Call-ID', 'opt1'],
                        ['CSeq', '1 OPTIONS'],
                    ],
                }),
                phone,
            ),
        close: () => {
            sock.close();
            rtp.close();
            for (const d of state.dialogs.values()) {
                clearTimeout(d.timer);
            }
        },
    };
}

module.exports = { startRegistrar };
