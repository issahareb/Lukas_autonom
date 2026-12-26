// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { it, expect } from "vitest";
import { euroCents, matchesPreview } from "./rule-preview";
const rule = {domain:"example.org",merchant:"seller",account:"office",limit:"50,00"};
const mail = (recipient: string) => ({tool:"email_send",riskTier:"R2",
  argumentsPreview:`An:      ${recipient}\nBetreff: Quote\n\nInternal reference user@example.org`});
const provider = {version:2,server:"shop",tool:"order",merchant:"seller",account:"office"};
const order = {currency:"EUR",amountMinor:5000,sku:"paper",quantity:2,unit:"pack"};
const request = (delta:object={}) => ({tool:"mcp__shop__order",riskTier:"R3",
  argumentsPreview:JSON.stringify({provider,order,afterSource:false,...delta})});
it("compares only one complete native recipient domain",()=>{
  expect(matchesPreview(mail("a+b@EXAMPLE.org"),rule)).toBe(true);
  for (const to of ["a@sub.example.org","a@example.org.evil","a@evil.org","a@example.org,b@evil.org",
    "a@example.org\nBcc: other@evil.org","a@exаmple.org","a@.example.org","A <a@example.org>"])
    expect(matchesPreview(mail(to),rule)).toBe(false);
  expect(matchesPreview({...mail("a@example.org"),riskTier:"R3"},rule)).toBe(false);
  expect(matchesPreview({...mail("a@example.org"),tool:"mcp__mail__send"},rule)).toBe(false);
});
it("uses integer cents and rejects invalid amounts",()=>{
  expect(euroCents("0,01")).toBe(1);
  expect(euroCents("49.9")).toBe(4990);
  for(const s of ["","0","01","-1","50.001","1e5","1,000.00","50 EUR","Infinity","50 "])
    expect(euroCents(s)).toBeNull();
});
it("matches the exact limit only for a matching merchant and account",()=>{
  expect(matchesPreview(request(),rule)).toBe(true);
  for(const delta of [{version:1},{merchant:"other"},{account:"private"},{server:"different"}])
    expect(matchesPreview(request({provider:{...provider,...delta}}),rule)).toBe(false);
  for(const delta of [{amountMinor:5001},{amountMinor:1.9},{amountMinor:"25"},{amountMinor:0},
    {currency:"USD"},{quantity:-1},{sku:null},{tip:200}])
    expect(matchesPreview(request({order:{...order,...delta}}),rule)).toBe(false);
  expect(matchesPreview(request({afterSource:true}),rule)).toBe(false);
  expect(matchesPreview({...request(),argumentsPreview:"invalid"},rule)).toBe(false);
});
