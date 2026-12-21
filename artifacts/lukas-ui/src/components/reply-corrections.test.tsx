// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/lib/i18n";
import { ReplyCorrections } from "./reply-corrections";

const row = { id: 8, note: "Asterbrücke Café nimmt nur Vorkasse.", mode: "recent", revision: 3, createdAt: "2026-12-01T12:23:34.000Z" };
const endpoint = "/api/lukas/reply-corrections";
const response = () => Response.json({corrections:[row],more:false});

function open(lang="en") {
  localStorage.setItem("lukas_sprache",lang);
  render(<LanguageProvider><ReplyCorrections/></LanguageProvider>);
  return screen.getByRole("button",{name:lang==="en"?"Your corrections":"Deine Korrekturen"});
}

beforeEach(()=>localStorage.removeItem("lukas_token"));
afterEach(()=>vi.unstubAllGlobals());

describe("personal correction controls",()=>{
  it("only requests operator notes after opening the panel, and removes them from the page when closed",async()=>{
    const fetch=vi.fn(async()=>response());
    vi.stubGlobal("fetch",fetch);
    const toggle=open("de");
    expect(fetch).not.toHaveBeenCalled();
    fireEvent.click(toggle);
    expect(await screen.findByText(row.note)).toBeInTheDocument();
    expect(screen.getByRole("option",{name:"Nur bei passendem Thema"})).toBeInTheDocument();
    expect(screen.getByRole("option",{name:"Pausiert"})).toBeInTheDocument();
    fireEvent.click(toggle);
    expect(screen.queryByText(row.note)).toBeNull();
    expect(toggle).toHaveAttribute("aria-expanded","false");
  });
  it("retains the old scope until the server confirms the exact note, and uses the next revision",async()=>{
    const pending: Array<(r:Response)=>void>=[];
    const requests: RequestInit[]=[];
    vi.stubGlobal("fetch",vi.fn(async(url:string,init:RequestInit)=>{
      if(url===endpoint && init.method==="GET")return response();
      if(url!==endpoint+"/8"||init.method!=="PATCH")throw Error("unexpected target");
      requests.push(init);
      return new Promise<Response>(resolve=>pending.push(resolve));
    }));
    fireEvent.click(open());
    const select=await screen.findByRole("combobox",{name:"Use correction 8"});
    fireEvent.change(select,{target:{value:"topic"}});
    expect(select).toHaveValue("recent");
    expect(select).toBeDisabled();
    expect(JSON.parse(String(requests[0].body))).toEqual({mode:"topic",revision:3});
    await act(async()=>pending[0](Response.json({...row,mode:"topic",revision:4})));
    await waitFor(()=>expect(select).toHaveValue("topic"));
    expect(screen.getByText("Correction setting saved.")).toBeInTheDocument();
    fireEvent.change(select,{target:{value:"paused"}});
    expect(JSON.parse(String(requests[1].body))).toEqual({mode:"paused",revision:4});
    await act(async()=>pending[1](Response.json({...row,mode:"paused",revision:5})));
    await waitFor(()=>expect(select).toHaveValue("paused"));
  });
  it.each([{id:88},{revision:3},{mode:"topic"},{note:"another note"},{createdAt:"2026-12-02T12:00:00Z"}])("rejects a mismatched update acknowledgement %o",async diff=>{
    vi.stubGlobal("fetch",vi.fn(async(url:string)=>url===endpoint?response():Response.json({...row,mode:"paused",revision:4,...diff})));
    fireEvent.click(open());
    const select=await screen.findByRole("combobox");
    fireEvent.change(select,{target:{value:"paused"}});
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.queryByText("Correction setting saved.")).toBeNull();
    expect(select).toBeDisabled();
    fireEvent.click(screen.getByRole("button",{name:"Reload corrections"}));
    expect(await screen.findByRole("combobox")).toHaveValue("recent");
  });
  it("an invalid list is not an empty list and cannot be changed",async()=>{
    vi.stubGlobal("fetch",vi.fn(async()=>Response.json({corrections:[row,row],more:false})));
    fireEvent.click(open());
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.queryByText(row.note)).toBeNull();
  });
  it("does not restore a closed panel from a late response",async()=>{
    let release!: (v:Response)=>void;
    vi.stubGlobal("fetch",vi.fn(async()=>new Promise<Response>(resolve=>{release=resolve;})));
    const toggle=open();
    fireEvent.click(toggle);
    fireEvent.click(toggle);
    await act(async()=>release(response()));
    expect(screen.queryByText(row.note)).toBeNull();
  });
});
