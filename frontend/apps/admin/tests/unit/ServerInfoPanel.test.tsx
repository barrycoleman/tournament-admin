import { describe, expect, it } from "vitest";
import { deviceUrl } from "../../src/devices/ServerInfoPanel";

describe("deviceUrl", () => {
  it("opens /pair on the LAN address, through the port the admin page itself was reached on", () => {
    expect(deviceUrl("192.168.68.90", { protocol: "http:", port: "5174" })).toBe("http://192.168.68.90:5174/pair");
  });

  it("follows the server when it picked another port", () => {
    expect(deviceUrl("10.0.0.5", { protocol: "http:", port: "8003" })).toBe("http://10.0.0.5:8003/pair");
  });

  it("leaves the port out when the page uses the protocol's default port", () => {
    expect(deviceUrl("10.0.0.5", { protocol: "https:", port: "" })).toBe("https://10.0.0.5/pair");
  });
});
