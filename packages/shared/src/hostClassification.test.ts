import { describe, expect, it } from "vite-plus/test";

import { isPrivateUseIpAddress, isPublicFaviconHost } from "./hostClassification.ts";

describe("isPrivateUseIpAddress", () => {
  it.each([
    ["10.0.0.1", true],
    ["172.16.0.1", true],
    ["172.31.255.254", true],
    ["192.168.1.20", true],
    ["[::ffff:c0a8:114]", true],
    ["[fd12:3456::1]", true],
    ["172.15.255.254", false],
    ["172.32.0.1", false],
    ["[::ffff:808:808]", false],
    ["[2001:db8::1]", false],
    ["169.254.1.1", false],
    ["100.64.0.1", false],
    ["0.0.0.0", false],
    ["box.local", false],
    ["box", false],
  ])("classifies %s as private-use: %s", (host, expected) => {
    expect(isPrivateUseIpAddress(host)).toBe(expected);
  });
});

describe("isPublicFaviconHost", () => {
  it("treats public hosts as public", () => {
    for (const host of [
      "github.com",
      "www.google.com",
      "t3.chat",
      "sub.domain.example.co.uk",
      "8.8.8.8",
      "1.1.1.1",
      "100.200.1.1",
      "172.32.0.1",
      "192.167.1.1",
      "11.0.0.1",
    ]) {
      expect(isPublicFaviconHost(host), host).toBe(true);
    }
  });

  it("detects private IPv4 ranges", () => {
    for (const host of [
      "0.0.0.0",
      "10.0.0.1",
      "10.255.255.255",
      "127.0.0.1",
      "192.168.1.10",
      "172.16.0.1",
      "172.31.255.255",
      "169.254.1.1",
    ]) {
      expect(isPublicFaviconHost(host), host).toBe(false);
    }
  });

  it("detects the Tailscale 100.64.0.0/10 range", () => {
    for (const host of ["100.64.0.1", "100.100.100.100", "100.126.17.15", "100.127.255.255"]) {
      expect(isPublicFaviconHost(host), host).toBe(false);
    }
    expect(isPublicFaviconHost("100.63.255.255")).toBe(true);
    expect(isPublicFaviconHost("100.128.0.1")).toBe(true);
  });

  it("detects private host names and suffixes", () => {
    for (const host of [
      "localhost",
      "air",
      "printer.local",
      "localhost.localdomain",
      "api.internal",
      "router.home.arpa",
      "home.arpa",
      "box.tailnet.ts.net",
      "AIR.TAILE8BEA7.TS.NET",
    ]) {
      expect(isPublicFaviconHost(host), host).toBe(false);
    }
  });
});
