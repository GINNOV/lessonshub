import { lookup } from 'node:dns/promises';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { process as parseAddress } from 'ipaddr.js';

const redirectStatuses = new Set([301, 302, 303, 307, 308]);

export function parsePublicLink(value: string) {
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port) {
    throw new Error('Invalid public link.');
  }
  return url;
}

function isPublicAddress(address: string) {
  return parseAddress(address).range() === 'unicast';
}

async function head(url: URL, signal: AbortSignal) {
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  const addresses = await lookup(hostname, { all: true });
  const destination = addresses[0];
  if (!destination || addresses.some(({ address }) => !isPublicAddress(address))) {
    throw new Error('Link must resolve to a public address.');
  }

  return new Promise<{ status: number; location?: string }>((resolve, reject) => {
    const request = url.protocol === 'https:' ? httpsRequest : httpRequest;
    const outgoing = request(url, {
      method: 'HEAD',
      agent: false,
      family: destination.family,
      lookup: (_hostname, _options, callback) => {
        callback(null, destination.address, destination.family);
      },
      signal,
    }, (response) => {
      response.resume();
      resolve({
        status: response.statusCode ?? 0,
        location: response.headers.location,
      });
    });
    outgoing.on('error', reject);
    outgoing.end();
  });
}

export async function checkPublicLink(value: string) {
  let url = parsePublicLink(value);
  const signal = AbortSignal.timeout(5000);

  for (let redirects = 0; redirects < 5; redirects++) {
    const { status, location } = await head(url, signal);
    if (!location || !redirectStatuses.has(status)) {
      return { success: status >= 200 && status < 300, status };
    }
    url = parsePublicLink(new URL(location, url).href);
  }

  throw new Error('Too many redirects.');
}
