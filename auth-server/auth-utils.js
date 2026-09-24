"use strict";

/** NetBIOS domain from AD_BASE_DN — e.g. DC=ad,DC=one-nds,DC=net → ONE-NDS */
function deriveAdDomain(baseDn) {
  const parts = String(baseDn).match(/DC=([^,]+)/gi);
  if (!parts || parts.length < 2) return "ONE-NDS";
  return parts[1].replace(/^DC=/i, "").toUpperCase();
}

/** express-ntlm expects ldap://host:port/BaseDN — validates password via AD SASL bind. */
function ntlmDomainControllerUrl(ldapUrl, baseDn) {
  const base = String(ldapUrl || "").replace(/\/$/, "");
  const pathStart = base.indexOf("/", base.indexOf("://") + 3);
  if (pathStart !== -1 && base.length > pathStart + 1) return base;
  return `${base}/${baseDn}`;
}

/** ldapjs v3 removed ldap.escape — inline RFC 4515 escape for filter values. */
function ldapEscape(value) {
  return String(value)
    .replace(/\\/g, "\\5c")
    .replace(/\*/g, "\\2a")
    .replace(/\(/g, "\\28")
    .replace(/\)/g, "\\29")
    .replace(/\0/g, "\\00");
}

function parseCorsOrigins(value) {
  return String(value || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function parseBearerToken(authHeader) {
  const header = String(authHeader || "");
  return header.startsWith("Bearer ") ? header.slice(7) : null;
}

/** DNS domain from AD_BASE_DN — e.g. DC=ad,DC=one-nds,DC=net → ad.one-nds.net */
function deriveUpnSuffix(baseDn) {
  const parts = String(baseDn || "").match(/DC=([^,]+)/gi);
  if (!parts || !parts.length) return "";
  return parts.map((part) => part.replace(/^DC=/i, "").trim()).filter(Boolean).join(".");
}

function looksLikeIpAddress(host) {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(String(host || "").trim());
}

/**
 * The UPN to bind with — `user@ad.one-nds.net`.
 *
 * The suffix comes from AD_BASE_DN, not from AD_DC: AD_DC is routinely pinned to
 * the domain controller's IP (the hostname does not resolve from Docker here),
 * and chopping the first label off an IP produced logins like
 * `nds-26013@168.0.5`, which AD rejects as invalid credentials.
 */
function resolveLoginUserDn(username, adDc, baseDn) {
  const name = String(username || "");
  if (name.includes("@")) return name;

  const fromBaseDn = deriveUpnSuffix(baseDn);
  if (fromBaseDn) return `${name}@${fromBaseDn}`;

  // No base DN to work from: a hostname still yields a usable suffix, an IP does not.
  const host = String(adDc || "").trim();
  if (!host || looksLikeIpAddress(host)) return name;
  const domain = host.split(".").slice(1).join(".");
  return domain ? `${name}@${domain}` : name;
}

function userFromJwtPayload(decoded) {
  return {
    username: decoded.username,
    name: decoded.name || decoded.username,
    email: decoded.email || "",
    // "ad" for Windows/LDAP identities, "external" for app_users rows.
    // Kept across refreshes so the UI can keep labelling the account correctly.
    source: decoded.source === "external" ? "external" : "ad",
  };
}

/**
 * Strip IPv6 wrappers so a client address can be compared as IPv4.
 * nginx hands us "::ffff:10.1.2.3" for an IPv4 client on a dual-stack socket.
 */
function normalizeIpv4(address) {
  const text = String(address || "").trim();
  if (!text) return "";
  const mapped = text.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (mapped) return mapped[1];
  if (text === "::1") return "127.0.0.1";
  return text;
}

/**
 * Hops that terminate TLS or publish Docker ports — never a browser.
 * Forwarded headers are read only when the TCP peer is one of these.
 * A direct client cannot supply X-Real-IP or X-Forwarded-For and be believed.
 * An address we cannot unwrap is treated as unknown (the caller then
 * classifies the client as external — fail closed).
 */
const TRUSTED_PROXY_HOP_CIDRS = "192.168.0.1/32,127.0.0.1/32,172.16.0.0/12";

function forwardedForHops(header) {
  return String(header || "")
    .split(",")
    .map((part) => normalizeIpv4(part.trim()))
    .filter(Boolean);
}

/**
 * The browser address.
 *
 * The socket peer is the source of truth. X-Real-IP and X-Forwarded-For are
 * a proxy's report, so they are read only when that peer is a trusted hop.
 * A direct client who sends those headers is still identified by the socket.
 */
function clientIpFromRequest(req) {
  const trustedHops = parseCidrList(TRUSTED_PROXY_HOP_CIDRS);
  const socket = normalizeIpv4(req.socket?.remoteAddress || "");
  if (!socket || !isInternalClient(socket, trustedHops)) return socket;

  const realIp = normalizeIpv4(req.headers["x-real-ip"] || "");
  const hops = forwardedForHops(req.headers["x-forwarded-for"]);
  const candidates = [];
  if (realIp) candidates.push(realIp);
  // Right-to-left: nginx $proxy_add_x_forwarded_for appends, so the rightmost
  // non-proxy hop is the address the trusted proxy actually saw.
  for (let i = hops.length - 1; i >= 0; i -= 1) candidates.push(hops[i]);

  for (const address of candidates) {
    if (!isInternalClient(address, trustedHops)) return address;
  }
  return "";
}

function ipv4ToInt(address) {
  const parts = String(address).split(".");
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const octet = Number(part);
    if (octet > 255) return null;
    value = value * 256 + octet;
  }
  return value;
}

/** "10.0.0.0/8, 192.168.0.0/16" → [{ base, mask }] (invalid entries dropped). */
function parseCidrList(value) {
  const networks = [];
  for (const entry of String(value || "").split(",").map((s) => s.trim()).filter(Boolean)) {
    const [addressPart, bitsPart] = entry.split("/");
    const base = ipv4ToInt(normalizeIpv4(addressPart));
    if (base === null) {
      console.warn("[network] ignoring unparseable INTERNAL_NETWORKS entry:", entry);
      continue;
    }
    const bits = bitsPart === undefined ? 32 : Number(bitsPart);
    if (!Number.isInteger(bits) || bits < 0 || bits > 32) {
      console.warn("[network] ignoring bad prefix length in INTERNAL_NETWORKS entry:", entry);
      continue;
    }
    // >>> 0 keeps the mask unsigned; /0 must not shift by 32 (a no-op in JS).
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
    networks.push({ base: (base & mask) >>> 0, mask });
  }
  return networks;
}

/** True when the client address falls inside one of the allowed networks. */
function isInternalClient(address, networks) {
  const value = ipv4ToInt(normalizeIpv4(address));
  if (value === null || !networks.length) return false;
  return networks.some(({ base, mask }) => ((value & mask) >>> 0) === base);
}

function refreshGraceExceeded(decoded, graceSec) {
  const expiredBy = Math.floor(Date.now() / 1000) - decoded.exp;
  return expiredBy > graceSec;
}

module.exports = {
  deriveAdDomain,
  deriveUpnSuffix,
  ntlmDomainControllerUrl,
  ldapEscape,
  parseCorsOrigins,
  parseBearerToken,
  resolveLoginUserDn,
  userFromJwtPayload,
  refreshGraceExceeded,
  normalizeIpv4,
  clientIpFromRequest,
  parseCidrList,
  isInternalClient,
};
