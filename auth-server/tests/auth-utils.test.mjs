import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import utils from "../auth-utils.js";

const {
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
} = utils;

describe("deriveAdDomain", () => {
  it("takes the second DC component as the NetBIOS name", () => {
    expect(deriveAdDomain("DC=ad,DC=one-nds,DC=net")).toBe("ONE-NDS");
  });

  it("falls back to ONE-NDS when there are fewer than two DC parts", () => {
    expect(deriveAdDomain("DC=local")).toBe("ONE-NDS");
    expect(deriveAdDomain("OU=People")).toBe("ONE-NDS");
    expect(deriveAdDomain("")).toBe("ONE-NDS");
  });

  it("is case-insensitive about the dc= prefix", () => {
    expect(deriveAdDomain("dc=ad,dc=corp,dc=net")).toBe("CORP");
  });
});

describe("deriveUpnSuffix", () => {
  it("joins every DC component with dots", () => {
    expect(deriveUpnSuffix("DC=ad,DC=one-nds,DC=net")).toBe("ad.one-nds.net");
  });

  it("returns empty string when there is nothing to derive from", () => {
    expect(deriveUpnSuffix("")).toBe("");
    expect(deriveUpnSuffix(null)).toBe("");
    expect(deriveUpnSuffix("OU=People,O=Acme")).toBe("");
  });
});

describe("ntlmDomainControllerUrl", () => {
  it("appends the base DN when the url carries no path", () => {
    expect(ntlmDomainControllerUrl("ldap://dc.example.net:389", "DC=ad,DC=net")).toBe(
      "ldap://dc.example.net:389/DC=ad,DC=net",
    );
  });

  it("keeps a url that already carries a path", () => {
    expect(ntlmDomainControllerUrl("ldap://dc.example.net:389/DC=other", "DC=ad")).toBe(
      "ldap://dc.example.net:389/DC=other",
    );
  });

  it("strips a trailing slash before deciding", () => {
    expect(ntlmDomainControllerUrl("ldap://dc.example.net:389/", "DC=ad")).toBe(
      "ldap://dc.example.net:389/DC=ad",
    );
  });

  it("tolerates an empty url", () => {
    expect(ntlmDomainControllerUrl("", "DC=ad")).toBe("/DC=ad");
    expect(ntlmDomainControllerUrl(null, "DC=ad")).toBe("/DC=ad");
  });
});

describe("ldapEscape", () => {
  it("escapes every RFC 4515 special character", () => {
    expect(ldapEscape("a*b(c)d\\e")).toBe("a\\2ab\\28c\\29d\\5ce");
  });

  it("escapes the NUL byte", () => {
    expect(ldapEscape("a\0b")).toBe("a\\00b");
  });

  it("escapes the backslash first so escapes are not double-escaped", () => {
    // "\\2a" would be the result of naively escaping "*" after "\" — check the
    // literal backslash becomes \5c and the star stays a separate escape.
    expect(ldapEscape("\\*")).toBe("\\5c\\2a");
  });

  it("leaves ordinary values untouched", () => {
    expect(ldapEscape("nds-26013")).toBe("nds-26013");
  });
});

describe("parseCorsOrigins", () => {
  it("splits, trims and drops blanks", () => {
    expect(parseCorsOrigins("http://a, http://b ,, http://c")).toEqual([
      "http://a",
      "http://b",
      "http://c",
    ]);
  });

  it("returns an empty list for empty input", () => {
    expect(parseCorsOrigins("")).toEqual([]);
    expect(parseCorsOrigins(undefined)).toEqual([]);
  });
});

describe("parseBearerToken", () => {
  it("extracts the token after the Bearer prefix", () => {
    expect(parseBearerToken("Bearer abc.def.ghi")).toBe("abc.def.ghi");
  });

  it("returns null for any other scheme or a missing header", () => {
    expect(parseBearerToken("Basic abc")).toBeNull();
    expect(parseBearerToken("bearer abc")).toBeNull(); // case-sensitive by design
    expect(parseBearerToken("")).toBeNull();
    expect(parseBearerToken(undefined)).toBeNull();
  });
});

describe("resolveLoginUserDn", () => {
  it("passes through a username that is already a UPN", () => {
    expect(resolveLoginUserDn("me@ad.one-nds.net", "10.168.0.5", "DC=ad,DC=net")).toBe(
      "me@ad.one-nds.net",
    );
  });

  it("prefers the suffix derived from the base DN", () => {
    expect(resolveLoginUserDn("nds-26013", "10.168.0.5", "DC=ad,DC=one-nds,DC=net")).toBe(
      "nds-26013@ad.one-nds.net",
    );
  });

  it("falls back to the AD_DC hostname's parent domain when there is no base DN", () => {
    expect(resolveLoginUserDn("nds-26013", "samba-ad.ad.one-nds.net", "")).toBe(
      "nds-26013@ad.one-nds.net",
    );
  });

  it("never builds a UPN out of an IP address", () => {
    // The regression this guards: "nds-26013@168.0.5", which AD rejects.
    expect(resolveLoginUserDn("nds-26013", "10.168.0.5", "")).toBe("nds-26013");
  });

  it("returns the bare name when nothing usable is configured", () => {
    expect(resolveLoginUserDn("nds-26013", "", "")).toBe("nds-26013");
    expect(resolveLoginUserDn("nds-26013", "localhost", "")).toBe("nds-26013");
    expect(resolveLoginUserDn(null, null, null)).toBe("");
  });
});

describe("userFromJwtPayload", () => {
  it("keeps the external source label", () => {
    expect(userFromJwtPayload({ username: "partner", source: "external" })).toEqual({
      username: "partner",
      name: "partner",
      email: "",
      source: "external",
    });
  });

  it("defaults every other source to ad", () => {
    expect(userFromJwtPayload({ username: "u", name: "U", email: "u@x", source: "ad" }).source).toBe("ad");
    expect(userFromJwtPayload({ username: "u", source: "something-else" }).source).toBe("ad");
    expect(userFromJwtPayload({ username: "u" }).source).toBe("ad");
  });

  it("falls back to the username when no display name is present", () => {
    expect(userFromJwtPayload({ username: "u" }).name).toBe("u");
  });
});

describe("refreshGraceExceeded", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-21T00:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());

  it("is false while the token is inside the grace window", () => {
    const now = Math.floor(Date.now() / 1000);
    expect(refreshGraceExceeded({ exp: now - 100 }, 900)).toBe(false);
  });

  it("is false for a token that has not expired at all", () => {
    const now = Math.floor(Date.now() / 1000);
    expect(refreshGraceExceeded({ exp: now + 3600 }, 900)).toBe(false);
  });

  it("is true once the token expired longer ago than the grace period", () => {
    const now = Math.floor(Date.now() / 1000);
    expect(refreshGraceExceeded({ exp: now - 1000 }, 900)).toBe(true);
  });
});

describe("normalizeIpv4", () => {
  it("unwraps an IPv4-mapped IPv6 address", () => {
    expect(normalizeIpv4("::ffff:10.1.2.3")).toBe("10.1.2.3");
  });

  it("maps IPv6 loopback to IPv4 loopback", () => {
    expect(normalizeIpv4("::1")).toBe("127.0.0.1");
  });

  it("trims and passes through anything else", () => {
    expect(normalizeIpv4("  10.1.2.3 ")).toBe("10.1.2.3");
    expect(normalizeIpv4("")).toBe("");
    expect(normalizeIpv4(null)).toBe("");
  });
});

describe("clientIpFromRequest", () => {
  const req = (headers, remoteAddress) => ({ headers, socket: { remoteAddress } });

  it("ignores forwarded headers when the socket peer is not a trusted proxy", () => {
    expect(
      clientIpFromRequest(req({ "x-real-ip": "10.1.2.3", "x-forwarded-for": "10.0.0.5" }, "8.8.8.8")),
    ).toBe("8.8.8.8");
  });

  it("reads X-Real-IP only after the socket peer is a trusted proxy", () => {
    expect(
      clientIpFromRequest(req({ "x-real-ip": "10.1.2.3", "x-forwarded-for": "9.9.9.9" }, "127.0.0.1")),
    ).toBe("10.1.2.3");
  });

  it("unwraps the HTTPS reverse proxy and uses the address it forwarded", () => {
    expect(
      clientIpFromRequest(
        req({ "x-real-ip": "192.168.0.1", "x-forwarded-for": "8.8.8.8" }, "192.168.0.1"),
      ),
    ).toBe("8.8.8.8");
  });

  it("walks X-Forwarded-For from the right, skipping proxy hops", () => {
    expect(
      clientIpFromRequest(
        req(
          { "x-real-ip": "192.168.0.1", "x-forwarded-for": "203.0.113.10, 192.168.0.1" },
          "192.168.0.1",
        ),
      ),
    ).toBe("203.0.113.10");
  });

  it("ignores a spoofed private address sitting in front of the real public hop", () => {
    expect(
      clientIpFromRequest(
        req({ "x-real-ip": "192.168.0.1", "x-forwarded-for": "10.0.0.5, 8.8.8.8" }, "192.168.0.1"),
      ),
    ).toBe("8.8.8.8");
  });

  it("returns empty when the only address is the reverse proxy (fail closed)", () => {
    expect(clientIpFromRequest(req({ "x-real-ip": "192.168.0.1" }, "192.168.0.1"))).toBe("");
  });

  it("falls back to X-Forwarded-For when the trusted proxy sent no X-Real-IP", () => {
    expect(clientIpFromRequest(req({ "x-forwarded-for": "9.9.9.9, 8.8.8.8" }, "127.0.0.1"))).toBe(
      "8.8.8.8",
    );
  });

  it("falls back to the socket peer when it is not a proxy hop", () => {
    expect(clientIpFromRequest(req({}, "::ffff:10.1.2.3"))).toBe("10.1.2.3");
  });

  it("returns empty string when nothing identifies the client", () => {
    expect(clientIpFromRequest({ headers: {} })).toBe("");
  });
});

describe("parseCidrList", () => {
  it("parses a comma-separated list into base/mask pairs", () => {
    expect(parseCidrList("10.0.0.0/8, 192.168.0.0/16")).toEqual([
      { base: 0x0a000000, mask: 0xff000000 },
      { base: 0xc0a80000, mask: 0xffff0000 },
    ]);
  });

  it("treats a bare address as a /32", () => {
    expect(parseCidrList("10.1.2.3")).toEqual([{ base: 0x0a010203, mask: 0xffffffff }]);
  });

  it("handles /0 without shifting by 32", () => {
    expect(parseCidrList("0.0.0.0/0")).toEqual([{ base: 0, mask: 0 }]);
  });

  it("masks host bits out of the base address", () => {
    expect(parseCidrList("10.1.2.3/8")).toEqual([{ base: 0x0a000000, mask: 0xff000000 }]);
  });

  it("drops unparseable entries and bad prefix lengths", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(parseCidrList("not-an-ip, 10.0.0.0/33, 10.0.0.0/-1, 999.1.1.1/8, 1.2.3/8")).toEqual([]);
    expect(parseCidrList("10.0.0.0/8, garbage")).toHaveLength(1);
    vi.restoreAllMocks();
  });

  it("returns an empty list for empty input", () => {
    expect(parseCidrList("")).toEqual([]);
    expect(parseCidrList(undefined)).toEqual([]);
  });
});

describe("isInternalClient", () => {
  const networks = parseCidrList("10.0.0.0/8,172.16.0.0/12,192.168.0.0/16");

  it("accepts addresses inside any configured network", () => {
    expect(isInternalClient("10.168.0.5", networks)).toBe(true);
    expect(isInternalClient("172.20.0.4", networks)).toBe(true);
    expect(isInternalClient("192.168.1.10", networks)).toBe(true);
    expect(isInternalClient("::ffff:10.1.2.3", networks)).toBe(true);
  });

  it("rejects addresses outside them", () => {
    expect(isInternalClient("8.8.8.8", networks)).toBe(false);
    expect(isInternalClient("172.32.0.1", networks)).toBe(false);
  });

  it("rejects unparseable addresses and an empty network list", () => {
    expect(isInternalClient("not-an-ip", networks)).toBe(false);
    expect(isInternalClient("10.1.2.3", [])).toBe(false);
  });
});
