// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { StrictMode } from 'react';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetWaiting } from '@/lib/message-queue';
import { clearHandoff, queueChat, queueFiles, readHandoff, rememberChat } from '@/lib/chat-draft';
const state = vi.hoisted(() => ({ messages: [] as unknown[], running: false, create: vi.fn(), invalidate: vi.fn(), see: vi.fn(), unread: false, marked: vi.fn() }));
vi.mock('@workspace/api-client-react', () => ({
  useListAnthropicConversations: () => ({data:[{id:51,title:'Erstes Gespräch',createdAt:'2026-11-07T12:00:00Z',unread:state.unread},{id:52,title:'Zweites Gespräch',createdAt:'2026-11-07T13:00:00Z'}]}),
  useGetAnthropicConversation: (id: number) => ({data:id?{id,title:'Gespräch',messages:state.messages,laeuft:state.running}:undefined}),
  useGetAgents: () => ({data:[{id:'texter',name:'Texter',purpose:'Schreibt Texte',builtIn:true}]}),
  useCreateAnthropicConversation: () => ({mutateAsync:state.create,isPending:false}),
  useSeeAnthropicConversation: () => ({mutateAsync:state.see}),
  useDeleteAnthropicConversation: () => ({mutateAsync:vi.fn()}),
  getListAnthropicConversationsQueryKey: () => ['conversations'],
  getGetAnthropicConversationQueryKey: (id: number) => ['conversations',id],
}));
vi.mock('@tanstack/react-query', () => ({useQueryClient:()=>({invalidateQueries:state.invalidate,setQueryData:state.marked})}));
vi.mock('@/hooks/use-mobile',()=>({useIsMobile:()=>true}));
vi.mock('@/hooks/use-voice-session',()=>({useVoiceSession:()=>({aktiv:false,status:'aus',zeilen:[],starten:vi.fn(),beenden:vi.fn()})}));
vi.mock('@/components/lukas-avatar',()=>({LukasAvatar:()=>null}));
import { ConversationList } from '@/components/conversation-list';
import { openChat, useOpenChat } from '@/lib/chat-bridge';
import ChatPage from './chat';
/** The page with the list of conversations next to it, as the frame of the dashboard shows them. */
function Chat() {
  const open = useOpenChat();
  return <><button type="button" onClick={() => openChat(null, vi.fn())}>Neuer Chat</button><ConversationList activeId={open?.activeId ?? null} busy={open?.busy ?? false} onSelect={id => openChat(id, vi.fn())} /><ChatPage /></>;
}
let sent: {url:string;content:string}[];
beforeEach(()=>{
  const prior=readHandoff();if(prior)clearHandoff(prior.id);
  sessionStorage.clear();forgetWaiting();state.running=false;state.messages=[];state.see.mockReset().mockResolvedValue(undefined);state.marked.mockReset();state.unread=false;state.create.mockReset().mockResolvedValue({id:55});state.invalidate.mockReset();sent=[];
  vi.stubGlobal('fetch',vi.fn(async(url:string,init?:RequestInit)=>{
    if(String(url).endsWith('/attachments/51') && init?.method==='POST'){
      const file=(init.body as FormData).get("files") as File;
      const video=file.name==="clip.MOV" || file.name==="lukas-media.mp4";
      return Response.json([{id:88,filename:file.name,mimeType:video?"video/quicktime":"text/plain",sizeBytes:file.size,kind:video?"video":"text"}]);
    }
    if(String(url).endsWith('/attachments/51'))return Response.json([{id:12,filename:'other.txt',mimeType:'text/plain',sizeBytes:34,kind:'text',messageId:null}]);
    if(String(url).endsWith('/messages')){
      sent.push({url:String(url),content:JSON.parse(String(init?.body)).content});
      const next = state.messages.length + 1;
      state.messages=[...state.messages,{id:next,role:'user',content:sent.at(-1)!.content,createdAt:new Date().toISOString()},{id:next+1,role:'assistant',content:'Erledigt',createdAt:new Date().toISOString()}];
      return new Response('data: {"content":"Erledigt"}\n\ndata: {"done":true}\n\n',{headers:{'Content-Type':'text/event-stream'}});
    }
    return Response.json([]);
  }));
  HTMLElement.prototype.scrollTo=vi.fn();
});
describe("Real chat site: navigation and input",()=>{
  it("counts an answer as read once somebody looks at it, not while the page is in the background", async () => {
    state.unread = true;
    const visible = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    rememberChat(51);
    render(<Chat/>);
    await screen.findByRole("textbox",{name:"Nachricht an Lukas"});
    expect(state.see).not.toHaveBeenCalled();
    visible.mockReturnValue("visible");
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(state.see).toHaveBeenCalledExactlyOnceWith({id:51});
    // The list loses its mark at once, the other conversations keep theirs.
    const [key, change] = state.marked.mock.calls[0];
    expect(key).toEqual(["conversations"]);
    expect(change([{id:51,unread:true},{id:52,unread:true}])).toEqual([{id:51,unread:false},{id:52,unread:true}]);
    visible.mockRestore();
  });
  it("keeps a home prompt as a draft until the route is visible and never charges on a failed plan handoff", async () => {
    sessionStorage.setItem("lukas.plan.automatic", "sample");
    sessionStorage.setItem("lukas.plan.session", JSON.stringify({key:"controller"}));
    const text = "Schreib ein Gedicht über Schnee";
    queueChat(text, "send");
    render(<StrictMode><Chat/></StrictMode>);
    const box = await screen.findByRole("textbox",{name:"Nachricht an Lukas"});
    expect(box).toHaveValue(text);
    expect(await screen.findByText(/nur dieser Text/)).toBeVisible();
    const dispatches = () => vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith("/plan/dispatch"));
    expect(dispatches()).toHaveLength(0);
    await userEvent.setup().click(screen.getByRole("button",{name:"Senden"}));
    await screen.findByText(/Abo-Auftrag unbestätigt/);
    expect(dispatches()).toHaveLength(1);
    expect(JSON.parse(String(dispatches()[0][1]?.body))).toEqual({
      prompt:text, key:"controller", model:"sample", id:expect.any(String),previous:null,
    });
    expect(box).toHaveValue(text);
    expect(sent).toHaveLength(0);
  });
  it("asks before ordinary API use and keeps the local day command available", async () => {
    sessionStorage.setItem("lukas.plan.automatic","sample");
    const confirm = vi.fn(()=>false);
    vi.stubGlobal("confirm",confirm);
    queueChat("Ruf Peter an", "send");
    render(<Chat/>);
    const user = userEvent.setup();
    const box = await screen.findByRole("textbox",{name:"Nachricht an Lukas"});
    await user.click(screen.getByRole("button",{name:"Senden"}));
    expect(confirm).toHaveBeenCalledOnce();
    expect(sent).toHaveLength(0);
    await user.clear(box);
    await user.type(box,"/heute{enter}");
    await waitFor(()=>expect(sent.map(m=>m.content)).toEqual(["/heute"]));
    expect(confirm).toHaveBeenCalledOnce();
  });
  it("opens a new chat from the hero input and sends exactly once, also under StrictMode",async()=>{
    queueChat('Meine unveränderte Hero-Anfrage','send');
    render(<StrictMode><Chat/></StrictMode>);
    await waitFor(()=>expect(sent).toHaveLength(1));
    expect(sent[0]).toEqual({url:'/api/anthropic/conversations/55/messages',content:'Meine unveränderte Hero-Anfrage'});
    expect(state.create).toHaveBeenCalledTimes(1);
    await waitFor(()=>expect(readHandoff()).toBeNull());
    expect(screen.getByRole('textbox',{name:'Nachricht an Lukas'})).toBeVisible();
  });
  it("asks about a notice in a conversation of its own and says so above the question",async()=>{
    const bodies:Record<string,unknown>[]=[];
    const plain=vi.mocked(fetch).getMockImplementation()!;
    vi.stubGlobal('fetch',vi.fn(async(url:string,init?:RequestInit)=>{if(String(url).endsWith('/messages'))bodies.push(JSON.parse(String(init?.body)));return plain(url,init);}));
    queueChat('Was heißt das?','send',{id:7,betreff:'Tagesbericht 28.12.2026'});
    render(<StrictMode><Chat/></StrictMode>);
    await waitFor(()=>expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({content:'Was heißt das?',meldung:7});
    expect(state.create).toHaveBeenCalledWith({data:{title:'Rückfrage: Tagesbericht 28.12.2026'}});
    // The next message is an ordinary one again.
    const box=screen.getByRole('textbox',{name:'Nachricht an Lukas'});
    await waitFor(()=>expect(box).toBeEnabled());
    expect(screen.queryByRole('button',{name:'Ohne diese Meldung fragen'})).not.toBeInTheDocument();
    await userEvent.setup().type(box,'Danke{enter}');
    await waitFor(()=>expect(bodies).toHaveLength(2));
    expect(bodies[1]).not.toHaveProperty('meldung');
  });
  it("keeps the notice when the question could not be sent, and lets it be removed",async()=>{
    const bodies:Record<string,unknown>[]=[];
    vi.stubGlobal('fetch',vi.fn(async(url:string,init?:RequestInit)=>{if(!String(url).endsWith('/messages'))return Response.json([]);bodies.push(JSON.parse(String(init?.body)));return Response.json({error:'Testfehler'},{status:503});}));
    queueChat('Was heißt das?','send',{id:7,betreff:'Zugang fehlt'});
    render(<Chat/>);await screen.findByText('Testfehler');
    const user=userEvent.setup();
    expect(screen.getByText('Zugang fehlt')).toBeVisible();
    await user.click(screen.getByRole('button',{name:'Senden'}));
    await waitFor(()=>expect(bodies.map(b=>b.meldung)).toEqual([7,7]));
    await user.click(await screen.findByRole('button',{name:'Ohne diese Meldung fragen'}));
    await user.click(screen.getByRole('button',{name:'Senden'}));
    await waitFor(()=>expect(bodies.map(b=>b.meldung)).toEqual([7,7,undefined]));
  });
  it("shows on stored questions which notice they were about",async()=>{
    sessionStorage.setItem('lukas_active_chat','51');
    state.messages=[{id:1,role:'user',content:'Was heißt das?',noticeId:7,noticeSubject:'Zugang fehlt',createdAt:new Date().toISOString()},{id:2,role:'assistant',content:'Es fehlt ein Passwort.',createdAt:new Date().toISOString()}];
    render(<Chat/>);
    expect(await screen.findByRole('link',{name:/Rückfrage zu\s*Zugang fehlt/})).toHaveAttribute('href','/meldungen');
  });
  it("receives the hero input in the event of a failed call creation",async()=>{
    queueChat('Diesen Text nicht verlieren','send');state.create.mockRejectedValue(new Error('offline'));
    render(<Chat/>);await screen.findByRole('alert');
    expect(readHandoff()?.content).toBe('Diesen Text nicht verlieren');expect(sent).toHaveLength(0);
    state.create.mockResolvedValue({id:56});await userEvent.setup().click(screen.getAllByRole('button',{name:/Neuer Chat/})[0]);
    await waitFor(()=>expect(readHandoff()).toBeNull());
    expect(sessionStorage.getItem('lukas_home_draft')).toBe('Diesen Text nicht verlieren');
  });
  it("opens the attachment entry as a new chat design without unsolicited sending",async()=>{
    queueChat('Text zur Datei','draft');render(<Chat/>);
    expect(await screen.findByRole('textbox',{name:'Nachricht an Lukas'})).toHaveValue('Text zur Datei');
    expect(sent).toHaveLength(0);
  });
  async function feedbackChat(reply: () => Promise<Response>, note: string | null = null) {
    state.messages=[{id:8,role:"assistant",content:"Ab 990 Euro.",createdAt:new Date().toISOString()}];
    const posts:string[]=[];
    vi.stubGlobal("fetch",vi.fn(async(url:string,init?:RequestInit)=>{
      if(String(url).endsWith("/feedback")) {
        posts.push(String(init?.body));
        return reply();
      }
      return Response.json([]);
    }));
    vi.stubGlobal("prompt",vi.fn(()=>note));
    const user=userEvent.setup();
    render(<Chat/>);
    await user.click(screen.getByRole("button",{name:'Erstes Gespräch'}));
    return {user,posts,good:screen.getByRole("button",{name:"Gute Antwort"}),poor:screen.getByRole("button",{name:"Schlechte Antwort"})};
  }
  it("cancelling the correction does not cast a negative vote",async()=>{
    const {user,posts,poor,good}=await feedbackChat(async()=>new Response(null,{status:204}));
    await user.click(poor);
    expect(posts).toHaveLength(0);
    expect(poor).toBeEnabled();
    await user.click(good);
    expect(posts.map(p=>JSON.parse(p))).toEqual([{gut:true,notiz:""}]);
  });
  it("an explicitly blank note still rates the answer, just once during a slow save",async()=>{
    let release!: (v:Response)=>void;
    const pending = new Promise<Response>(resolve=>{release=resolve;});
    const {user,posts,poor,good}=await feedbackChat(()=>pending,"");
    await user.dblClick(poor);
    await user.click(good);
    expect(posts.map(p=>JSON.parse(p))).toEqual([{gut:false,notiz:""}]);
    expect(poor).toBeDisabled();
    expect(good).toBeDisabled();
    await act(async()=>{release(new Response(null,{status:204}));await pending;});
    expect(await screen.findByText("Danke, ist notiert")).toBeInTheDocument();
  });
  it("a rejected vote can be retried and is not shown as saved",async()=>{
    const {user,posts,poor,good}=await feedbackChat(async()=>new Response(null,{status:503}),"nicht aktuell");
    await user.click(poor);
    expect(await screen.findByText("Bewertung nicht gespeichert. Bitte erneut versuchen.")).toBeInTheDocument();
    expect(screen.queryByText("Danke, ist notiert")).toBeNull();
    expect(poor).toBeEnabled();
    expect(good).toBeEnabled();
    expect(posts).toHaveLength(1);
  });
  it("send Anna's thumb down and note to this exact answer",async()=>{
    state.messages=[{id:7,role:'user',content:'Was kostet ein Shop?',createdAt:new Date().toISOString()},{id:8,role:'assistant',content:'Ab 990 Euro.',createdAt:new Date().toISOString()}];
    const posts:{url:string;body:string}[]=[];
    vi.stubGlobal('fetch',vi.fn(async(url:string,init?:RequestInit)=>{if(String(url).endsWith('/feedback')){posts.push({url:String(url),body:String(init?.body)});return new Response(null,{status:204});}return Response.json([]);}));
    vi.stubGlobal('prompt',vi.fn(()=>'Shop kostet 1490'));
    const user=userEvent.setup();render(<Chat/>);
    await user.click(screen.getByRole('button',{name:'Erstes Gespräch'}));
    expect(screen.getAllByRole('button',{name:'Schlechte Antwort'})).toHaveLength(1);
    await user.click(screen.getByRole('button',{name:'Schlechte Antwort'}));
    await waitFor(()=>expect(posts).toHaveLength(1));
    expect(posts[0].url).toBe('/api/anthropic/conversations/51/messages/8/feedback');
    expect(JSON.parse(posts[0].body)).toEqual({gut:false,notiz:'Shop kostet 1490'});
    expect(screen.getByRole('button',{name:'Gute Antwort'})).toBeDisabled();
  });
  it.each([["large.mov","video/quicktime",129],["large.pdf","application/pdf",21]] as const)(
    "rejects oversized %s before upload, then accepts a 100 MiB iPhone video", async (name,type,mib) => {
    const user = userEvent.setup();
    const {container} = render(<Chat/>);
    await user.click(screen.getByRole('button',{name:'Erstes Gespräch'}));
    const input=container.querySelector<HTMLInputElement>('input[type=file]')!;
    const fixture = (n:string,t:string,size:number) =>
      Object.defineProperty(new File(["test"],n,{type:t}), "size", {value:size*1024*1024});
    const uploads = () => vi.mocked(fetch).mock.calls.filter(([url,init])=>String(url).endsWith('/attachments/51') && init?.method==="POST");
    await user.upload(input,fixture(name,type,mib));
    expect(await screen.findByRole("alert")).toHaveTextContent("Maximal 128 MiB");
    expect(uploads()).toHaveLength(0);
    await user.upload(input,fixture('clip.MOV','',100));
    await waitFor(()=>expect(uploads()).toHaveLength(1));
    const mode=await screen.findByRole("combobox",{name:"Videoanalyse"});
    expect(mode).toHaveValue("overview");
    expect(await screen.findByText(/ausgewählte Bilder und alle Tonspuren/)).toHaveTextContent("Kosten");
    await user.selectOptions(mode,"precision");
    expect(await screen.findByText(/alle Bilder und Tonspuren/)).toHaveTextContent("Kosten");
    expect(screen.queryByRole("alert")).toBeNull();
  });
  it("counts previous uploads when enforcing one video and 128 MiB per turn",async()=>{
    const user=userEvent.setup();
    const {container}=render(<Chat/>);
    await user.click(screen.getByRole('button',{name:'Erstes Gespräch'}));
    const input=container.querySelector<HTMLInputElement>("input[type=file]")!;
    const clip=Object.defineProperty(new File(["test"],"clip.MOV",{type:"video/quicktime"}),"size",{value:128*1024*1024});
    await user.upload(input,clip);
    await screen.findByRole("combobox",{name:"Videoanalyse"});
    for(const file of [new File(["x"],"two.mp4",{type:"video/mp4"}),new File(["x"],"note.txt",{type:"text/plain"})]){
      await user.upload(input,file);
      expect(await screen.findByRole("alert")).toHaveTextContent("pro Nachricht");
    }
    expect(vi.mocked(fetch).mock.calls.filter(([url,init])=>String(url).endsWith("/attachments/51") && init?.method==="POST")).toHaveLength(1);
  });
  it.each(["overview","precision","detail","classic"])("sends the video setting %s only with the selected clip",async mode=>{
    const user=userEvent.setup();
    const {container}=render(<Chat/>);
    await user.click(screen.getByRole("button",{name:'Erstes Gespräch'}));
    await user.upload(container.querySelector<HTMLInputElement>("input[type=file]")!,new File(["test"],"clip.MOV",{type:"video/quicktime"}));
    const select=await screen.findByRole("combobox",{name:"Videoanalyse"});
    await user.selectOptions(select,mode);
    if(mode==="detail") {
      const field=screen.getByRole("textbox",{name:"Sekunde im Video"});
      await user.type(field,"601");
      await user.click(screen.getByRole("button",{name:"Senden"}));
      expect(sent).toHaveLength(0);
      await user.clear(field);
      await user.type(field,"12,5");
      await user.selectOptions(screen.getByRole("combobox",{name:"Position des Ausschnitts"}),"right");
    }
    await user.type(screen.getByRole("textbox",{name:"Nachricht an Lukas"}),"Review{enter}");
    await waitFor(()=>expect(sent).toHaveLength(1));
    const post=vi.mocked(fetch).mock.calls.find(([url])=>String(url).endsWith("/messages"))!;
    expect(JSON.parse(String(post[1]?.body))).toEqual({content:"Review",attachmentIds:[88],sprache:"de",frontier:true,grafiken:true,
      videoMode:mode,...(mode==="detail"?{videoRegion:"right",videoAt:12.5}:{})});
  });
  it.each([true,false])("sends the visible attachment IDs only, including an explicit empty list (file %s)",async selected=>{
    const user=userEvent.setup();
    const {container}=render(<Chat/>);
    await user.click(screen.getByRole('button',{name:'Erstes Gespräch'}));
    if(selected){
      await user.upload(container.querySelector<HTMLInputElement>('input[type=file]')!,new File(['Test'],'note.txt',{type:'text/plain'}));
      expect(await screen.findByText('note.txt')).toBeVisible();
    }
    await user.type(screen.getByRole('textbox',{name:'Nachricht an Lukas'}),'Read this{enter}');
    await waitFor(()=>expect(sent).toHaveLength(1));
    const post=vi.mocked(fetch).mock.calls.find(([url])=>String(url).endsWith('/messages'))!;
    expect(JSON.parse(String(post[1]?.body))).toEqual({content:'Read this',attachmentIds:selected?[88]:[],sprache:'de',frontier:true,grafiken:true});
  });
  it("receive separate drafts at the exchange of conversations",async()=>{
    const user=userEvent.setup();render(<Chat/>);
    await user.click(screen.getByRole('button',{name:'Erstes Gespräch'}));
    await user.type(screen.getByRole('textbox',{name:'Nachricht an Lukas'}),'Entwurf eins');
    await user.click(screen.getByRole('button',{name:'Zweites Gespräch'}));
    expect(screen.getByRole('textbox',{name:'Nachricht an Lukas'})).toHaveValue('');
    await user.type(screen.getByRole('textbox',{name:'Nachricht an Lukas'}),'Entwurf zwei');
    await user.click(screen.getByRole('button',{name:'Erstes Gespräch'}));
    expect(screen.getByRole('textbox',{name:'Nachricht an Lukas'})).toHaveValue('Entwurf eins');
  });
  it("restores a rejected text and does not automatically double send after re-mounting",async()=>{
    queueChat('Gesicherte Anfrage','send');vi.stubGlobal('fetch',vi.fn(async(url:string)=>String(url).endsWith('/messages')?Response.json({error:'Testfehler'},{status:503}):Response.json([])));
    const view=render(<Chat/>);
    await waitFor(()=>expect(screen.getByRole('textbox',{name:'Nachricht an Lukas'})).toHaveValue('Gesicherte Anfrage'));
    await screen.findByText('Testfehler');expect(readHandoff()?.attempted).toBe(true);
    const count=vi.mocked(fetch).mock.calls.filter(([url])=>String(url).endsWith('/messages')).length;
    view.unmount();render(<Chat/>);await screen.findByRole('alert');
    expect(vi.mocked(fetch).mock.calls.filter(([url])=>String(url).endsWith('/messages'))).toHaveLength(count);
  });
  it("sends the structured query to the right conversation",async()=>{
    sessionStorage.setItem('lukas_active_chat','51');
    const result={surface:'lukas-rueckfrage',id:'frage-a',conversationId:51,fragen:[{frage:'Welche Variante möchtest du?',optionen:['Kurz','Ausführlich']}]};
    state.messages=[{id:1,role:'assistant',content:'Welche Variante?',createdAt:new Date().toISOString(),steps:[{tool:'frage_betreiber',input:'{}',ok:true,result:JSON.stringify(result),ms:1}]}];
    const user=userEvent.setup();render(<Chat/>);
    const card=await screen.findByRole('region',{name:'Lukas hat eine Rückfrage'});
    expect(card.closest('.chat-messages')).not.toBeNull();
    await user.click(screen.getByRole('radio',{name:/Kurz/}));
    await waitFor(()=>expect(sent).toHaveLength(1));
    expect(sent[0].url).toContain('/51/messages');expect(sent[0].content).toContain('Antwort: Kurz');
  });
  it("also preserves a normal draft after HTTP-200 until memory confirmation",async()=>{
    sessionStorage.setItem('lukas_active_chat','51');
    vi.stubGlobal('fetch',vi.fn((url:string,init?:RequestInit)=>String(url).endsWith('/messages')?Promise.resolve(new Response(new ReadableStream({start(controller){init?.signal?.addEventListener('abort',()=>controller.error(new DOMException('Aborted','AbortError')));}}),{headers:{'Content-Type':'text/event-stream'}})):Promise.resolve(Response.json([]))));
    const user=userEvent.setup(),view=render(<Chat/>);
    await user.type(screen.getByRole('textbox',{name:'Nachricht an Lukas'}),'Noch nicht bestätigt');
    await user.click(screen.getByRole('button',{name:'Senden'}));
    await waitFor(()=>expect(vi.mocked(fetch).mock.calls.some(([url])=>String(url).endsWith('/messages'))).toBe(true));
    expect(sessionStorage.getItem('lukas_draft_51')).toBe('Noch nicht bestätigt');
    view.unmount();expect(sessionStorage.getItem('lukas_draft_51')).toBe('Noch nicht bestätigt');
  });
  it("overwrites an existing chat draft in the case of a rejected question",async()=>{
    sessionStorage.setItem('lukas_active_chat','51');sessionStorage.setItem('lukas_draft_51','Mein anderer Entwurf');
    const result={surface:'lukas-rueckfrage',id:'frage-fehler',conversationId:51,fragen:[{frage:'Welche Variante möchtest du?',optionen:['Kurz','Ausführlich']}]};
    state.messages=[{id:1,role:'assistant',content:'Bitte wählen',createdAt:new Date().toISOString(),steps:[{tool:'frage_betreiber',input:'{}',ok:true,result:JSON.stringify(result),ms:1}]}];
    vi.stubGlobal('fetch',vi.fn(async(url:string)=>String(url).endsWith('/messages')?Response.json({error:'Testfehler'},{status:503}):Response.json([])));
    const user=userEvent.setup();render(<Chat/>);
    await user.click(await screen.findByRole('radio',{name:/Kurz/}));
    await screen.findByText('Die Antwort konnte nicht bestätigt werden. Deine Eingabe bleibt erhalten.');
    expect(sessionStorage.getItem('lukas_draft_51')).toBe('Mein anderer Entwurf');
    expect(document.querySelector('[aria-label="Nachricht an Lukas"]')).toHaveValue('Mein anderer Entwurf');
  });

  it("receives the input in the event of memory errors after the already open HTTP-200 stream",async()=>{
    sessionStorage.setItem('lukas_active_chat','51');
    vi.stubGlobal('fetch',vi.fn(async(url:string)=>String(url).endsWith('/messages')?new Response('data: {"error":"Speichern fehlgeschlagen"}\n\n',{headers:{'Content-Type':'text/event-stream'}}):Response.json([])));
    const user=userEvent.setup();render(<Chat/>);
    await user.type(screen.getByRole('textbox',{name:'Nachricht an Lukas'}),'Nicht verlieren');await user.click(screen.getByRole('button',{name:'Senden'}));
    await screen.findByText('Speichern fehlgeschlagen');
    expect(screen.getByRole('textbox',{name:'Nachricht an Lukas'})).toHaveValue('Nicht verlieren');
    expect(sessionStorage.getItem('lukas_draft_51')).toBe('Nicht verlieren');
  });

  it("Removes an old Hero handover after consciously corrected and confirmed sending",async()=>{
    queueChat('Ursprüngliche Anfrage','send');
    vi.stubGlobal('fetch',vi.fn(async(url:string)=>String(url).endsWith('/messages')?Response.json({error:'Testfehler'},{status:503}):Response.json([])));
    const user=userEvent.setup();render(<Chat/>);await screen.findByText('Testfehler');
    expect(readHandoff()?.attempted).toBe(true);
    const input=screen.getByRole('textbox',{name:'Nachricht an Lukas'});await user.clear(input);await user.type(input,'Korrigierte Anfrage');
    vi.stubGlobal('fetch',vi.fn(async(url:string)=>String(url).endsWith('/messages')?new Response('data: {"savedMessageId":123}\n\ndata: {"done":true}\n\n',{headers:{'Content-Type':'text/event-stream'}}):Response.json([])));
    await user.click(screen.getByRole('button',{name:'Senden'}));await waitFor(()=>expect(readHandoff()).toBeNull());
  });

  async function streamingChat() {
    sessionStorage.setItem('lukas_active_chat','51');
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    const cancel = vi.fn();
    const stream = new ReadableStream<Uint8Array>({start(c){controller=c;}, cancel});
    vi.stubGlobal('fetch',vi.fn(async(url:string)=>String(url).endsWith('/messages')
      ? new Response(stream,{headers:{'Content-Type':'text/event-stream'}}) : Response.json([])));
    const user=userEvent.setup();
    const view=render(<Chat/>);
    await user.type(screen.getByRole('textbox',{name:'Nachricht an Lukas'}),'Worauf läufst du?');
    await user.click(screen.getByRole('button',{name:'Senden'}));
    const p=(event:unknown)=>controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`));
    const closeValue=()=>controller.close();
    expect(screen.getByRole('button',{name:'Antwort stoppen'})).toBeInTheDocument();
    return {user,p,closeValue,view,cancel,fail:(error:Error)=>controller.error(error)};
  }

  function expectSingleSend() {
    const urls = vi.mocked(fetch).mock.calls.map(([url]) => String(url));
    expect(urls.filter(url => url.endsWith("/messages"))).toHaveLength(1);
    expect(urls.some(url => url.endsWith("/stop"))).toBe(false);
  }

  it("keeps a terminal error visible after the user message was saved", async () => {
    const {p, closeValue} = await streamingChat();
    await act(async () => { p({savedMessageId: 10}); p({error: "Testfehler"}); closeValue(); });
    expect(await screen.findByText("Testfehler")).toBeVisible();
    expect(screen.queryByText("Verbindung war weg")).toBeNull();
  });

  describe("messages written while he works", () => {
    const field = () => screen.getByRole("textbox", {name: "Nachricht an Lukas"});
    const bodies = (suffix: string) => vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith(suffix)).map(([, init]) => JSON.parse(String(init?.body)));
    const waitingList = () => screen.queryByRole("list", {name: "Wartende Nachrichten"});
    /** One running answer, and every further message answered at once. */
    async function busy(add = () => new Response(null, {status: 202})) {
      const chat = await streamingChat();
      const first = vi.mocked(fetch).getMockImplementation()!;
      vi.mocked(fetch).mockImplementation(async (url, init) => {
        if (String(url).endsWith("/add")) return add();
        if (String(url).endsWith("/messages")) {
          const {content} = JSON.parse(String(init?.body));
          const id = 20 + state.messages.length;
          state.messages = [...state.messages, {id, role: "user", content, createdAt: new Date().toISOString()}, {id: id + 1, role: "assistant", content: `Antwort auf ${content}`, createdAt: new Date().toISOString()}];
          return new Response(`data: {"savedMessageId":${id}}\n\ndata: {"content":"Antwort auf ${content}"}\n\ndata: {"done":true}\n\n`);
        }
        return first(url, init);
      });
      await act(async () => { chat.p({savedMessageId: 10}); });
      const answer = async (...between: object[]) => {
        state.messages = [{id: 10, role: "user", content: "Worauf läufst du?", createdAt: new Date().toISOString()}, ...between, {id: 15, role: "assistant", content: "Auf GPT.", createdAt: new Date().toISOString()}];
        await act(async () => { chat.p({content: "Auf GPT."}); chat.p({done: true}); chat.closeValue(); });
      };
      return {...chat, answer};
    }

    it("wait in order, can be changed or removed, and go out one after another afterwards", async () => {
      const {user, answer} = await busy();
      for (const text of ["Eins", "Weg damit", "Drei"]) await user.type(field(), `${text}{Enter}`);
      expect(bodies("/messages")).toHaveLength(1);
      expect(within(waitingList()!).getAllByRole("listitem").map(li => li.querySelector("span")!.textContent)).toEqual(["Eins", "Weg damit", "Drei"]);
      await user.click(screen.getAllByRole("button", {name: "Wartende Nachricht entfernen"})[1]);
      await user.click(screen.getAllByRole("button", {name: "Wartende Nachricht bearbeiten"})[1]);
      expect(field()).toHaveValue("Drei");
      await user.type(field(), " und vier");
      await user.click(screen.getByRole("button", {name: "In die Warteschlange"}));
      expect(field()).toHaveValue("");
      await answer();
      await waitFor(() => expect(bodies("/messages").slice(1)).toMatchObject([{content: "Eins", gewartet: true}, {content: "Drei und vier", gewartet: true}]));
      await waitFor(() => expect(waitingList()).toBeNull());
      expect(sessionStorage.getItem("lukas_waiting_51")).toBeNull();
    });

    it("join the running answer after a tap and are not sent a second time", async () => {
      const {user, p, answer} = await busy();
      await user.type(field(), "Filtere die Ergebnisse von heute{Enter}");
      await user.click(screen.getByRole("button", {name: "Jetzt senden"}));
      const [{key, content}] = bodies("/add");
      expect(content).toBe("Filtere die Ergebnisse von heute");
      expect(within(waitingList()!).getByRole("status")).toHaveTextContent("Lukas liest sie nach diesem Schritt");
      await act(async () => { p({hinzugefuegt: {key, messageId: 12}}); });
      expect(waitingList()).toBeNull();
      expect(screen.getByText("Filtere die Ergebnisse von heute")).toBeVisible();
      await answer({id: 12, role: "user", content: "Filtere die Ergebnisse von heute", createdAt: new Date().toISOString()});
      expect(await screen.findByText("Auf GPT.")).toBeVisible();
      expect(screen.getAllByText("Filtere die Ergebnisse von heute")).toHaveLength(1);
      expect(bodies("/messages")).toHaveLength(1);
    });

    it("join the running answer automatically for a correction and are not sent a second time", async () => {
      const {user, p, answer} = await busy();
      await user.type(field(), "Nur die von heute{Enter}");
      await waitFor(() => expect(bodies("/add")).toHaveLength(1));
      expect(bodies("/add")[0]).toMatchObject({priority: true});
      const [{key, content}] = bodies("/add");
      expect(content).toBe("Nur die von heute");
      expect(within(waitingList()!).getByRole("status")).toHaveTextContent("Lukas liest sie nach diesem Schritt");
      await act(async () => { p({hinzugefuegt: {key, messageId: 12}}); });
      expect(waitingList()).toBeNull();
      expect(screen.getByText("Nur die von heute")).toBeVisible();
      await answer({id: 12, role: "user", content: "Nur die von heute", createdAt: new Date().toISOString()});
      expect(await screen.findByText("Auf GPT.")).toBeVisible();
      expect(screen.getAllByText("Nur die von heute")).toHaveLength(1);
      expect(bodies("/messages")).toHaveLength(1);
    });

    it("go out as the next message when the answer was already finished", async () => {
      const {user, answer} = await busy(() => new Response(null, {status: 409}));
      await user.type(field(), "Noch etwas{Enter}");
      await user.click(screen.getByRole("button", {name: "Jetzt senden"}));
      expect(await screen.findByRole("button", {name: "Jetzt senden"})).toBeVisible();
      await answer();
      await waitFor(() => expect(bodies("/messages")[1]).toMatchObject({content: "Noch etwas", gewartet: true}));
    });

    it("stay after a stop until somebody sends them", async () => {
      const {user} = await busy();
      await user.type(field(), "Später{Enter}");
      await user.click(screen.getByRole("button", {name: "Antwort stoppen"}));
      await waitFor(() => expect(screen.queryByRole("button", {name: "Antwort stoppen"})).toBeNull());
      expect(bodies("/messages")).toHaveLength(1);
      await user.click(screen.getByRole("button", {name: "Jetzt senden"}));
      await waitFor(() => expect(bodies("/messages")).toHaveLength(2));
      expect(bodies("/messages")[1]).not.toHaveProperty("gewartet");
      await waitFor(() => expect(waitingList()).toBeNull());
    });

    it("never offer to push a command into the running answer", async () => {
      const {user} = await busy();
      await user.type(field(), "/ziel Jeden Tag lesen{Enter}");
      expect(waitingList()).toBeVisible();
      expect(screen.queryByRole("button", {name: "Jetzt senden"})).toBeNull();
    });
  });

  it("targets a stop at the current message only", async () => {
    const {user,p} = await streamingChat();
    await act(async () => { p({savedMessageId: 10}); });
    await user.click(screen.getByRole("button", {name: "Antwort stoppen"}));
    const key = (suffix: string) => new Headers(vi.mocked(fetch).mock.calls.find(([url]) => String(url).endsWith(suffix))?.[1]?.headers).get("X-Lukas-Turn");
    expect(key("/messages")).toHaveLength(36);
    expect(key("/stop")).toBe(key("/messages"));
  });

  it("shows a missing response on reopening a saved but unanswered message", async () => {
    sessionStorage.setItem("lukas_active_chat", "51");
    state.messages = [{id:10, role:"user", content:"Frage", createdAt:new Date().toISOString()}];
    render(<Chat/>);
    expect(await screen.findByText("Die Antwort ist nicht angekommen")).toBeVisible();
    expect(sent).toHaveLength(0);
  });

  it("recovers a stored answer on pageshow without resending or stopping server work",async()=>{
    const {p,view}=await streamingChat();
    await act(async()=>{p({savedMessageId: 11});});
    state.messages=[{id:10,role:"assistant",content:"Alt",createdAt:new Date().toISOString()}];
    view.rerender(<Chat/>);
    expect(screen.getByRole("button",{name:"Antwort stoppen"})).toBeVisible();
    state.invalidate.mockClear();
    await act(async()=>{window.dispatchEvent(new Event("pageshow"));});
    expect(state.invalidate).toHaveBeenCalled();
    state.messages=[...state.messages,{id:11,role:"user",content:"Frage",createdAt:new Date().toISOString()},{id:12,role:"assistant",content:"Gespeichert",createdAt:new Date().toISOString()}];
    view.rerender(<Chat/>);
    await waitFor(()=>expect(screen.queryByRole("button",{name:"Antwort stoppen"})).toBeNull());
    expect(screen.getAllByText("Gespeichert")).toHaveLength(1);
    expectSingleSend();
  });

  it("restores the unconfirmed draft when a frozen mobile reader closes on resume", async () => {
    const {cancel} = await streamingChat();
    const now = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 13_000);
    try {
      await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
      expect(cancel).toHaveBeenCalledTimes(1);
      expect(screen.getByRole("textbox", {name:"Nachricht an Lukas"})).toHaveValue("Worauf läufst du?");
      expect(sessionStorage.getItem("lukas_draft_51")).toBe("Worauf läufst du?");
      expect(screen.getByText(/bevor deine Nachricht bestätigt war/)).toBeVisible();
      expect(screen.queryByText("Verbindung war weg")).toBeNull();
      expectSingleSend();
    } finally { now.mockRestore(); }
  });

  it("ignores hidden events and resumes a stalled confirmed turn only on return", async () => {
    const {p, cancel, view} = await streamingChat();
    await act(async () => { p({savedMessageId: 11}); });
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    const now = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 13_000);
    try {
      state.invalidate.mockClear();
      await act(async () => {
        document.dispatchEvent(new Event("visibilitychange"));
        window.dispatchEvent(new Event("online"));
      });
      expect(state.invalidate).not.toHaveBeenCalled();
      expect(cancel).not.toHaveBeenCalled();
      visibility.mockReturnValue("visible");
      await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
      expect(cancel).toHaveBeenCalledTimes(1);
      expect(screen.getByText("Verbindung war weg")).toBeVisible();
      expect(screen.getByRole("textbox", {name:"Nachricht an Lukas"})).toHaveValue("");
      expectSingleSend();
      view.unmount();
      state.invalidate.mockClear();
      window.dispatchEvent(new Event("online"));
      expect(state.invalidate).not.toHaveBeenCalled();
    } finally { now.mockRestore(); visibility.mockRestore(); }
  });

  it.each(["eof", "network", "browser abort"])("recovers after %s without replaying the POST", async kind => {
    const {p, fail, closeValue, view} = await streamingChat();
    const createdAt = new Date().toISOString();
    state.messages = [{id:10, role:"assistant", content:"Alte Antwort", createdAt}];
    view.rerender(<Chat/>);
    await act(async () => { p({savedMessageId:11}); });
    await act(async () => {
      if (kind === "eof") closeValue();
      else fail(kind === "network" ? new TypeError("Load failed") : new DOMException("Interrupted", "AbortError"));
    });
    expect(screen.getByText("Verbindung war weg")).toBeVisible();
    state.invalidate.mockClear();
    await act(async () => { window.dispatchEvent(new Event("online")); });
    expect(state.invalidate).toHaveBeenCalledWith({queryKey:["conversations",51]});
    state.running = true;
    state.messages = [...state.messages, {id:11, role:"user", content:"Worauf läufst du?", createdAt}];
    view.rerender(<Chat/>);
    expect(screen.getByText("Verbindung war weg")).toBeVisible();
    state.running = false;
    state.messages = [...state.messages, {id:12, role:"assistant", content:"Nachgeliefert", createdAt}];
    view.rerender(<Chat/>);
    await act(async () => { window.dispatchEvent(new Event("online")); });
    expect(screen.queryByText("Verbindung war weg")).toBeNull();
    expect(screen.getAllByText("Nachgeliefert")).toHaveLength(1);
    expectSingleSend();
  });

  it("keeps a responsive stream open across a short app switch", async () => {
    const {p, cancel, closeValue} = await streamingChat();
    await act(async () => { p({savedMessageId:11}); });
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("online"));
      p({content:"Noch verbunden"});
    });
    expect(cancel).not.toHaveBeenCalled();
    expect(screen.getByText("Noch verbunden")).toBeVisible();
    await act(async () => { p({done:true}); closeValue(); });
    expectSingleSend();
  });

  it("reports real progress outside the collapsed steps and clears it on a verified reply",async()=>{
    const {p,closeValue}=await streamingChat();
    await act(async()=>{p({tool:"web_search",input:"private"});});
    expect(screen.getByText("Ich suche im Netz.")).toBeVisible();
    await act(async()=>{p({step:{tool:"web_search",input:"private",ok:true,result:"private",ms:100}});p({tool:"web_search"});});
    expect(screen.getByText("Die erste Websuche ist abgeschlossen. Ich suche im Netz.")).toBeVisible();
    await act(async()=>{p({content:"Ergebnis"});});
    expect(screen.queryByText(/Ich suche im Netz/)).toBeNull();
    await act(async()=>{p({done:true});closeValue();});
  });

  it("batches tiny deltas in fixed windows and immediately replaces pending text with the verified answer",async()=>{
    const {p,closeValue}=await streamingChat();
    vi.useFakeTimers();
    try {
      await act(async()=>{ p({delta:'Grü'}); });
      await act(async()=>{ await vi.advanceTimersByTimeAsync(150); p({delta:'ße aus Essen!'}); });
      expect(document.querySelector('.chat-rich-text')).toBeNull();
      await act(async()=>{ await vi.advanceTimersByTimeAsync(50); });
      // From here on the words flow in, and what is visible is always a beginning of the text.
      await act(async()=>{ await vi.advanceTimersByTimeAsync(200); });
      const begun=document.querySelector('.chat-rich-text')!.textContent!;
      expect(begun.length).toBeGreaterThan(0);
      expect('Grüße aus Essen!'.startsWith(begun)).toBe(true);
      await act(async()=>{ await vi.advanceTimersByTimeAsync(500); });
      expect(screen.getByText('Grüße aus Essen!')).toBeVisible();
      await act(async()=>{ p({delta:' Veraltet'}); p({content:'Geprüfte Antwort'}); });
      expect(screen.getByText('Geprüfte Antwort')).toBeVisible();
      await act(async()=>{ await vi.advanceTimersByTimeAsync(500); });
      expect(screen.queryByText(/Veraltet/)).toBeNull();
      expect(screen.getByText('Geprüfte Antwort')).toBeVisible();
      await act(async()=>{ p({done:true}); closeValue(); });
    } finally { vi.useRealTimers(); }
  });

  it("keeps the verified turn visible exactly once while the saved conversation catches up",async()=>{
    const {p,view,closeValue}=await streamingChat();
    await act(async()=>{
      p({savedMessageId:9}); p({delta:'Entwurf'}); p({content:'Endfassung'}); p({done:true}); closeValue();
    });
    expect(screen.getByText('Endfassung')).toBeVisible();
    expect(screen.queryByText('Entwurf')).toBeNull();
    state.messages=[{id:9,role:'user',content:'Worauf läufst du?',createdAt:new Date().toISOString()}];
    view.rerender(<Chat/>);
    expect(screen.getAllByText('Worauf läufst du?')).toHaveLength(1);
    expect(screen.getByText('Endfassung')).toBeVisible();
    state.messages=[...state.messages,{id:10,role:'assistant',content:'Endfassung',createdAt:new Date().toISOString()}];
    view.rerender(<Chat/>);
    expect(screen.getAllByText('Endfassung')).toHaveLength(1);
    expect(screen.getByRole('button',{name:'Gute Antwort'})).toBeVisible();
  });

  it("shows what Lukas noted from a message once and keeps it when the saved message arrives",async()=>{
    const {p,view,closeValue}=await streamingChat();
    await act(async()=>{
      p({savedMessageId:9}); p({korrektur:{id:4,note:'Zu lang',mode:'recent',revision:0,createdAt:new Date().toISOString()}});
    });
    expect(screen.getByText('Für alle Antworten gemerkt')).toBeVisible();
    await act(async()=>{ p({content:'Kurz.'}); p({done:true}); closeValue(); });
    state.messages=[{id:9,role:'user',content:'Worauf läufst du?',createdAt:new Date().toISOString()},{id:10,role:'assistant',content:'Kurz.',createdAt:new Date().toISOString()}];
    view.rerender(<Chat/>);
    expect(screen.getAllByText('Für alle Antworten gemerkt')).toHaveLength(1);
  });

  it("preserves pending notes, drops a superseded draft and cancels pending updates on stop",async()=>{
    const {p,user}=await streamingChat();
    await act(async()=>{ p({delta:'Eine Notiz'}); p({zwischen:true}); p({delta:'Alter Text'}); p({neustart:true}); });
    expect(screen.queryByText('Eine Notiz')).toBeNull();
    await user.click(screen.getByRole('button',{name:'Arbeitet …'}));
    expect(screen.getByText('Eine Notiz')).toBeVisible();
    expect(screen.queryByText('Alter Text')).toBeNull();
    await act(async()=>{ p({delta:'Neue Antwort'}); });
    expect(await screen.findByText('Neue Antwort')).toBeVisible();
    await act(async()=>{ p({delta:' Rest'}); });
    await user.click(screen.getByRole('button',{name:'Antwort stoppen'}));
    await waitFor(()=>expect(screen.queryByText(/Neue Antwort/)).toBeNull());
    expect(screen.queryByRole('button',{name:'Arbeitet …'})).toBeNull();
  });

  it("keeps live details behind a stable, tappable status during every phase",async()=>{
    const {p,user,closeValue}=await streamingChat();
    const header=screen.getByRole('button',{name:'Arbeitet …'});
    expect(header).toHaveAttribute('aria-expanded','false');
    await act(async()=>{
      p({savedMessageId:9}); p({runde:1}); p({denken:'Ich prüfe mein Selbstbild.'});
      p({videoProgress:'Analysiere Bild 42'});
    });
    p({delta:'Ich schaue '});p({delta:'kurz nach.'});
    expect(await screen.findByText('Ich schaue kurz nach.')).toBeInTheDocument();
    expect(screen.queryByText(/Ich prüfe mein Selbstbild|Liest Gespräch und Gedächtnis|Analysiere Bild 42/)).toBeNull();
    await act(async()=>{ p({zwischen:true});p({tool:'github_read_path',input:'{"path":"src/x.ts"}'}); });
    expect(screen.getByRole('button',{name:'Arbeitet …'})).toBe(header);
    expect(screen.queryByText(/src\/x\.ts|Liest Code auf GitHub|Ich schaue kurz nach/)).toBeNull();
    await user.click(header);
    expect(header).toHaveAttribute('aria-expanded','true');
    const list=screen.getByRole('list',{name:'Arbeitsschritte'});
    expect(list).toHaveTextContent('Analysiere Bild 42');
    expect(list).toHaveTextContent('Liest Code auf GitHub');
    expect(list).toHaveTextContent('src/x.ts');
    expect(list).toHaveTextContent(/Ich prüfe mein Selbstbild\.\s+Ich schaue kurz nach\./);
    p({step:{tool:'github_read_path',input:'{"path":"src/x.ts"}',result:'ok',ok:true,ms:300}});
    expect(await screen.findByRole('button',{name:/Datei gelesen\s*src\/x\.ts/})).toBeInTheDocument();
    await user.click(header);
    expect(list).not.toBeInTheDocument();
    expect(header).toHaveAttribute('aria-expanded','false');
    p({delta:'Auf '});p({delta:'GPT'});
    expect(await screen.findByText('Auf GPT')).toBeInTheDocument();
    p({neustart:true});p({delta:'Auf Claude'});
    expect(await screen.findByText('Auf Claude')).toBeInTheDocument();
    expect(screen.queryByText('Auf GPT')).not.toBeInTheDocument();
    p({content:'Ich laufe auf openai:gpt-6.3-terra.'});
    expect(await screen.findByText('Ich laufe auf openai:gpt-6.3-terra.')).toBeInTheDocument();
    // Wait for the final frame and post-stream state updates before cleanup.
    await act(async () => { p({done:true}); closeValue(); });
    expect(screen.queryByRole('button',{name:'Antwort stoppen'})).not.toBeInTheDocument();
    expect(screen.getByRole('textbox',{name:'Nachricht an Lukas'})).toBeEnabled();
  });
  it("shows stored work folded in: duration, step number, timeline in order",async()=>{
    sessionStorage.setItem('lukas_active_chat','51');
    state.messages=[{id:1,role:'user',content:'Frage',createdAt:'2026-12-17T01:00:00Z'},{id:2,role:'assistant',content:'Antwort',createdAt:'2026-12-17T01:01:05Z',steps:[
      {tool:'gedanke',input:'',result:'Erst die Datei lesen.',ok:true,ms:0},
      {tool:'github_read_path',input:'{"path":"a.ts"}',result:'inhalt',ok:true,ms:200},
      {tool:'mcp_find_tool',input:'{"query":"x"}',result:'nichts',ok:false,ms:30},
      {tool:'gedanke',input:'',result:'Jetzt antworten.',ok:true,ms:0}]}];
    const user=userEvent.setup();render(<Chat/>);
    const knopf=await screen.findByRole('button',{name:/^Arbeitsschritte/});
    expect(knopf).toHaveTextContent(/Arbeitsschritte\s*1$/);
    expect(screen.queryByText('1 min 5 s')).toBeNull();
    expect(knopf).toHaveAttribute('aria-expanded','false');
    expect(screen.queryByText('Datei gelesen')).not.toBeInTheDocument();
    await user.click(knopf);
    const list=screen.getByRole('list',{name:'Arbeitsschritte'});
    expect(list).toHaveTextContent('1 min 5 s');
    expect(list).toHaveTextContent('2 Schritte');
    expect(list.textContent).toMatch(/Erst die Datei lesen\..*Datei gelesen.*Werkzeug gesucht.*Jetzt antworten\..*Fertig/);
  });

  it("always has something to unfold, even before the first thought",async()=>{
    sessionStorage.setItem('lukas_active_chat','51');
    vi.stubGlobal('fetch',vi.fn((url:string)=>String(url).endsWith('/messages')?new Promise<Response>(()=>{}):Promise.resolve(Response.json([]))));
    const user=userEvent.setup();render(<Chat/>);
    await user.type(screen.getByRole('textbox',{name:'Nachricht an Lukas'}),'Hallo{enter}');
    await user.click(await screen.findByRole('button',{name:'Arbeitet …'}));
    expect(screen.getByRole('list',{name:'Arbeitsschritte'})).toHaveTextContent('Liest Gespräch und Gedächtnis');
  });

  const request=(more={})=>({id:41,conversationId:51,tool:'email_send',riskTier:'R3',status:'pending',expired:false,decidedAt:null,
    argumentsPreview:'An:      kunde@example.com\nBetreff: Dein Angebot\n\nHallo,\nhier ist das Angebot.',createdAt:new Date().toISOString(),expiresAt:new Date(Date.now()+600000).toISOString(),...more});
  function approvalChat(rows:unknown[]) {
    sessionStorage.setItem('lukas_active_chat','51');
    const posts:{url:string;body?:Record<string,unknown>}[]=[];
    vi.stubGlobal('fetch',vi.fn(async(url:string,init?:RequestInit)=>{
      if(init?.method==='POST'){posts.push({url:String(url),body:init.body?JSON.parse(String(init.body)):undefined});
        if(String(url).endsWith('/messages'))return new Response('data: {"savedMessageId":3}\n\ndata: {"done":true}\n\n',{headers:{'Content-Type':'text/event-stream'}});
        const status=String(url).endsWith('/deny')?'denied':'allowed';
        rows=rows.map(r=>({...r as object,...((r as {id:number}).id===Number(String(url).split('/').at(-2))?{status,decidedAt:new Date().toISOString()}:{})}));
        return Response.json(rows.find(r=>(r as {id:number}).id===Number(String(url).split('/').at(-2))));
      }
      return Response.json(String(url).endsWith('/lukas/approvals?conversation=51')?rows:[]);
    }));
    render(<Chat/>);
    return {user:userEvent.setup(),posts};
  }
  it("resumes a sensitive call once by card ID without offering a blanket grant",async()=>{
    const {user,posts}=approvalChat([request({tool:"ruf_an",riskTier:"R2",
      argumentsPreview:JSON.stringify({nummer:"+12025550123",anlass:"Check opening hours"})})]);
    const card=await screen.findByRole("region",{name:"Freigabe nötig"});
    expect(card).toHaveTextContent("+12025550123");
    expect(screen.queryByRole("button",{name:"Für diese Sitzung immer erlauben"})).not.toBeInTheDocument();
    await user.click(screen.getByRole("button",{name:"Einmal erlauben"}));
    await waitFor(()=>expect(posts).toHaveLength(2));
    expect(posts[0].url).toBe("/api/lukas/approvals/41/allow");
    expect(posts[1].body?.freigabe).toBe(41);
  });
  it("shows the email that needs approval inside the chat and runs exactly this one after the click",async()=>{
    const {user,posts}=approvalChat([request()]);
    const card=await screen.findByRole('region',{name:'Freigabe nötig'});
    for(const text of ['E-Mail senden','Dein Angebot','riskant'])expect(card).toHaveTextContent(text);
    expect(card).toHaveTextContent('Hallo, hier ist das Angebot.');
    expect(screen.queryByRole('button',{name:'Für diese Sitzung immer erlauben'})).not.toBeInTheDocument();
    await user.click(screen.getByRole('button',{name:'Einmal erlauben'}));
    await waitFor(()=>expect(posts).toHaveLength(2));
    expect(posts[0].url).toBe('/api/lukas/approvals/41/allow');
    expect(posts[1]).toEqual({url:'/api/anthropic/conversations/51/messages',body:{content:'Freigabe #41 erteilt: E-Mail senden',attachmentIds:[],sprache:'de',frontier:true,grafiken:true,freigabe:41}});
    expect(await screen.findByTestId('chat-approval-41')).toHaveTextContent('erlaubt');
  });
  it("a second open request stays open when the first one is allowed",async()=>{
    const {user,posts}=approvalChat([request(),request({id:42,argumentsPreview:'An:      andere@example.com\nBetreff: Zwei\n\nText'})]);
    await waitFor(()=>expect(screen.getAllByRole('region',{name:'Freigabe nötig'})).toHaveLength(2));
    await user.click(screen.getAllByRole('button',{name:'Einmal erlauben'})[0]);
    await waitFor(()=>expect(posts).toHaveLength(2));
    expect(posts.filter(p=>p.url.includes('/approvals/')).map(p=>p.url)).toEqual(['/api/lukas/approvals/41/allow']);
    expect(screen.getAllByRole('region',{name:'Freigabe nötig'})).toHaveLength(1);
  });
  it("denies the old draft before a change and keeps the text for the correction",async()=>{
    const {user,posts}=approvalChat([request()]);
    await user.click(await screen.findByRole('button',{name:'Entwurf ändern'}));
    await waitFor(()=>expect(screen.getByRole('textbox',{name:'Nachricht an Lukas'})).toHaveValue('Ändere den Entwurf an kunde@example.com: '));
    expect(posts.map(p=>p.url)).toEqual(['/api/lukas/approvals/41/deny']);
  });

  it("asks about a frontier model while Lukas waits, sends the click and clears the card with the answer",async()=>{
    sessionStorage.setItem('lukas_active_chat','51');
    const card={id:'c1',grund:'schwer',bisher:'GPT-6.1 Terra',status:'offen',modelle:[{spec:'openai:gpt-6.3-astra',name:'GPT-6.3 Astra',factor:8}]};
    const clicks:unknown[]=[];let stream!:ReadableStreamDefaultController<Uint8Array>;
    const event=(data:unknown)=>stream.enqueue(new TextEncoder().encode('data: '+JSON.stringify(data)+'\n\n'));
    vi.stubGlobal('fetch',vi.fn(async(url:string,init?:RequestInit)=>{
      if(String(url).endsWith('/messages'))return new Response(new ReadableStream<Uint8Array>({start(c){stream=c;event({savedMessageId:3});event({frontier:card});}}),{headers:{'Content-Type':'text/event-stream'}});
      if(String(url).endsWith('/51/frontier')&&init?.method==='POST'){clicks.push(JSON.parse(String(init.body)));return Response.json({ok:true,karte:{...card,status:'erlaubt',modell:'openai:gpt-6.3-astra'}});}
      return Response.json([]);
    }));
    const user=userEvent.setup();render(<Chat/>);
    await user.type(screen.getByRole('textbox',{name:'Nachricht an Lukas'}),'Baue die App{enter}');
    expect(await screen.findByRole('region',{name:/Darf ich dafür ein Spitzenmodell nutzen/})).toHaveTextContent('GPT-6.3 Astra');
    await user.click(screen.getByRole('button',{name:'Für diese Aufgabe erlauben'}));
    expect(await screen.findByText('GPT-6.3 Astra übernimmt diese Aufgabe.')).toBeVisible();
    expect(clicks).toEqual([{karte:'c1',erlauben:true,sprache:'de',modell:'openai:gpt-6.3-astra'}]);
    event({done:true});stream.close();
    await waitFor(()=>expect(screen.queryByText('GPT-6.3 Astra übernimmt diese Aufgabe.')).toBeNull());
  });
  it("sends the chosen model and depth, and nothing on automatic",async()=>{
    sessionStorage.setItem('lukas_active_chat','51');localStorage.removeItem('lukas_chat_modell');localStorage.removeItem('lukas_chat_denken');
    const bodies:Record<string,unknown>[]=[];
    vi.stubGlobal('fetch',vi.fn(async(url:string,init?:RequestInit)=>{
      if(String(url).endsWith('/messages')){bodies.push(JSON.parse(String(init?.body)));return new Response('data: {"savedMessageId":3}\n\ndata: {"modell":"anthropic:claude-x","denktiefe":"high","bedarf":{"art":"data","stufe":"small","punkte":1},"eigenerServer":true}\n\ndata: {"done":true}\n\n',{headers:{'Content-Type':'text/event-stream'}});}
      if(String(url).endsWith('/lukas/modelle'))return Response.json({anbieter:[
        {id:'anthropic',name:'Anthropic',verbunden:true,schluessel:'x',modelle:[{id:'claude-x',name:'Claude X',denken:['low','high']},{id:'claude-alt',name:'Claude Alt'},{id:'nur-text',name:'Nur Text',ohneWerkzeuge:true}]},
        {id:'openai',name:'OpenAI',verbunden:false,schluessel:'y',modelle:[{id:'gpt',name:'GPT'}]}]});
      return Response.json([]);
    }));
    const user=userEvent.setup();render(<Chat/>);
    const field=()=>screen.getByRole('textbox',{name:'Nachricht an Lukas'});
    await user.type(field(),'Eins{enter}');
    await waitFor(()=>expect(bodies).toHaveLength(1));
    expect(bodies[0]).not.toHaveProperty('modell');expect(bodies[0]).not.toHaveProperty('denktiefe');
    await user.click(await screen.findByRole('button',{name:'Modell und Denktiefe: Auto, Auto'}));
    expect(screen.getAllByRole('radio').map(r=>r.textContent)).toEqual(['Auto','Niedrig','Mittel','Hoch','Sehr hoch','Maximal']);
    expect(await screen.findByText(/Zuletzt benutzt: Claude X · Hoch · auf deinem eigenen Server/)).toHaveTextContent('Frage zu deinen Daten: ein kleines Modell reicht');
    await user.click(screen.getByRole('button',{name:/Modell auswählen/}));
    expect(screen.queryByText('GPT')).not.toBeInTheDocument();
    expect(screen.queryByText('Nur Text')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button',{name:/Claude X/}));
    expect(screen.getAllByRole('radio').map(r=>r.textContent)).toEqual(['Auto','Niedrig','Hoch']);
    await user.click(screen.getByRole('radio',{name:'Hoch'}));
    await user.keyboard('{Escape}');
    await user.type(field(),'Zwei{enter}');
    await waitFor(()=>expect(bodies).toHaveLength(2));
    expect(bodies[1]).toMatchObject({modell:'anthropic:claude-x',denktiefe:'high'});
    // A model without levels falls back to automatic instead of keeping an impossible one.
    await user.click(await screen.findByRole('button',{name:'Modell und Denktiefe: Claude X, Hoch'}));
    await user.click(screen.getByRole('button',{name:/^Claude X/}));
    await user.click(screen.getByRole('button',{name:/Claude Alt/}));
    expect(screen.getByText('Dieses Modell hat keine einstellbare Denktiefe.')).toBeInTheDocument();
    expect(localStorage.getItem('lukas_chat_denken')).toBeNull();
    localStorage.removeItem('lukas_chat_modell');
  });
  it("offers files, photos and plugins in one menu and switches a plugin off",async()=>{
    sessionStorage.setItem('lukas_active_chat','51');
    const patches:string[]=[];
    vi.stubGlobal('fetch',vi.fn(async(url:string,init?:RequestInit)=>{
      if(init?.method==='PATCH'){patches.push(`${url} ${init.body}`);return Response.json({});}
      if(String(url).endsWith('/lukas/mcp'))return Response.json({servers:[{id:3,name:'Higgsfield',status:'connected',enabled:true},{id:4,name:'Notion',status:'needs_auth',enabled:true}]});
      return Response.json([]);
    }));
    const user=userEvent.setup();render(<Chat/>);
    await user.click(screen.getByRole('button',{name:'Dateien oder Plugins hinzufügen'}));
    expect(screen.getByRole('button',{name:/Fotos und Videos/})).toBeInTheDocument();
    expect(screen.getByRole('button',{name:/^Dateien\s*PDF/})).toBeInTheDocument();
    await user.click(await screen.findByRole('switch',{name:'Higgsfield'}));
    await waitFor(()=>expect(patches).toEqual(['/api/lukas/mcp/3 {"enabled":false}']));
    expect(screen.queryByRole('switch',{name:'Notion'})).not.toBeInTheDocument();
    expect(screen.getByRole('link',{name:'Plugins verwalten'})).toHaveAttribute('href','/plugins');
  });
});

describe("Files are visible, never only named", () => {
  const signed = "/api/attachments/file/90?until=1&key=a";
  const png = () => new File(["bild"], "Angebot.png", { type: "image/png" });
  let uploaded!: () => void;
  let answered!: () => void;
  let posted: { content: string; attachmentIds: number[] }[];
  beforeEach(() => {
    posted = [];
    const row = { id: 90, filename: "Angebot.png", mimeType: "image/png", sizeBytes: 4, kind: "image", url: signed, messageId: null as number | null };
    const upload = new Promise<void>(resolve => { uploaded = resolve; });
    const reply = new Promise<void>(resolve => { answered = resolve; });
    vi.stubGlobal("URL", class extends URL { static createObjectURL = () => "blob:angebot"; static revokeObjectURL = vi.fn(); });
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (/\/attachments\/\d+$/.test(url)) {
        if (init?.method !== "POST") return Response.json(posted.length ? [row] : []);
        await upload;
        return Response.json([row], { status: 201 });
      }
      if (String(url).endsWith("/messages")) {
        posted.push(JSON.parse(String(init?.body)));
        row.messageId = 1;
        const text = new TextEncoder();
        return new Response(new ReadableStream({ async start(line) {
          line.enqueue(text.encode('data: {"savedMessageId":1}\n\n'));
          await reply;
          const at = new Date().toISOString();
          state.messages = [{ id: 1, role: "user", content: posted[0].content, createdAt: at }, { id: 2, role: "assistant", content: "Gesehen", createdAt: at }];
          line.enqueue(text.encode('data: {"content":"Gesehen"}\n\ndata: {"done":true}\n\n'));
          line.close();
        } }), { headers: { "Content-Type": "text/event-stream" } });
      }
      return Response.json([]);
    }));
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it("shows a picture in the bar during the upload, while sending and in the stored message", async () => {
    const user = userEvent.setup();
    render(<Chat />);
    await user.click(screen.getByRole("button", { name: "Erstes Gespräch" }));
    await user.upload(screen.getByTestId("input-files"), png());
    const bar = screen.getByRole("list", { name: "Angehängte Dateien" });
    expect(screen.getByRole("img", { name: "Angebot.png" })).toHaveAttribute("src", "blob:angebot");
    expect(screen.getByRole("status", { name: "lädt hoch…" })).toBeInTheDocument();
    await act(async () => uploaded());
    expect(await screen.findByRole("button", { name: "Angebot.png entfernen" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Senden" }));
    // On its way: the picture has left the bar and stands in the conversation, without a stand-in text.
    await waitFor(() => expect(bar).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Angebot.png öffnen" })).toBeInTheDocument();
    expect(screen.queryByText("(Datei angehängt)")).toBeNull();
    expect(posted[0]).toMatchObject({ content: "(Datei angehängt)", attachmentIds: [90] });
    await act(async () => answered());
    expect(await screen.findByText("Gesehen")).toBeInTheDocument();
    expect(screen.getAllByRole("img", { name: "Angebot.png" })).toHaveLength(1);
    expect(screen.queryByText("(Datei angehängt)")).toBeNull();
  });

  it("takes files from the start page into the new conversation without sending them", async () => {
    queueFiles([png()]);
    queueChat("Bitte prüfen", "draft");
    render(<StrictMode><Chat /></StrictMode>);
    expect(await screen.findByRole("img", { name: "Angebot.png" })).toBeInTheDocument();
    await act(async () => uploaded());
    expect(await screen.findByRole("button", { name: "Angebot.png entfernen" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Nachricht an Lukas" })).toHaveValue("Bitte prüfen");
    expect(vi.mocked(fetch).mock.calls.filter(([url, init]) => String(url).endsWith("/attachments/55") && init?.method === "POST")).toHaveLength(1);
    expect(posted).toHaveLength(0);
  });

  it("says so when a file of an old message no longer exists", async () => {
    state.messages = [{ id: 1, role: "user", content: "(File attached)", createdAt: new Date().toISOString() }];
    const user = userEvent.setup();
    render(<Chat />);
    await user.click(screen.getByRole("button", { name: "Erstes Gespräch" }));
    expect(await screen.findByText("Datei nicht mehr vorhanden")).toBeInTheDocument();
    expect(screen.queryByText("(File attached)")).toBeNull();
  });
});

describe("Private media actions in the composer", () => {
  const request = "https://youtu.be/abcdefghijk?si=test Kannst du das Video downloaden und in mp3 konvertieren?";
  const exports = () => vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith("/media/export"));
  it.each(["www.instagram.com/reel/demo/?foo=1","x.com/demo/status/123","youtu.be/abcdefghijk","vm.tiktok.com/demo"])("previews %s only on demand and lets the user attach before asking",async (path)=>{
    const user=userEvent.setup(), link="https://"+path;
    const prior=globalThis.fetch;
    vi.stubGlobal("URL",class extends URL {static createObjectURL=()=>"blob:preview";static revokeObjectURL=vi.fn();});
    vi.stubGlobal("fetch",vi.fn(async (url:string, init?:RequestInit)=>{
      if(String(url).endsWith("/media/export")) return new Response(new Uint8Array([1,2,3]),{
        headers:{"Content-Type":"video/mp4","Content-Disposition":'attachment; filename="lukas-media.mp4"',"Content-Length":"3"}
      });
      return prior(url,init);
    }));
    render(<StrictMode><Chat/></StrictMode>);
    await user.click(screen.getByRole("button",{name:"Erstes Gespräch"}));
    const input=screen.getByRole("textbox",{name:"Nachricht an Lukas"});
    await user.click(input);
    await user.paste(link);
    expect(exports()).toHaveLength(0);
    expect(screen.getByRole("link",{name:/Beim Anbieter ansehen/})).toHaveAttribute("href",link);
    await user.click(screen.getByRole("button",{name:"MP4 erstellen"}));
    expect(await screen.findByLabelText("Vorschau des Videos")).toHaveAttribute("src","blob:preview");
    expect(exports()).toHaveLength(1);
    expect(sent).toHaveLength(0);
    await user.click(screen.getByRole("button",{name:"Für Lukas zur Analyse anhängen"}));
    await waitFor(()=>expect(input).toHaveValue("Beschreibe dieses Video und erkläre, was passiert."));
    expect(sent).toHaveLength(0);
  });
  it("keeps the pasted source local until an explicit action, then saves a checked MP3 without sending chat text", async () => {
    const user = userEvent.setup();
    const create = vi.fn(()=>"blob:owner-test"), revoke = vi.fn();
    vi.stubGlobal("URL", class extends URL { static createObjectURL=create;static revokeObjectURL=revoke; });
    const prior = globalThis.fetch;
    vi.stubGlobal("fetch",vi.fn(async (url:string, init?:RequestInit) => {
      if(String(url).endsWith("/media/export")) return new Response(new Uint8Array([1,2,3]),{
        headers:{"Content-Type":"audio/mpeg","Content-Disposition":'attachment; filename="lukas-media.mp3"',"Content-Length":"3"}
      });
      return prior(url,init);
    }));
    render(<StrictMode><Chat/></StrictMode>);
    await user.click(screen.getByRole("button",{name:'Erstes Gespräch'}));
    const input=screen.getByRole("textbox",{name:"Nachricht an Lukas"});
    await user.click(input);
    await user.paste(request);
    expect(screen.getByRole("button",{name:"MP3 erstellen"})).toBeVisible();
    expect(exports()).toHaveLength(0);
    await user.click(screen.getByRole("button",{name:"Medienexport starten"}));
    const file=await screen.findByRole("link",{name:/Datei sichern/});
    expect(file).toHaveAttribute("download","lukas-media.mp3");
    expect(file).toHaveAttribute("href","blob:owner-test");
    expect(create).toHaveBeenCalledTimes(1);
    expect(exports()).toHaveLength(1);
    expect(JSON.parse(String(exports()[0][1]?.body))).toEqual({format:"mp3",url:"https://youtu.be/abcdefghijk?si=test",authorized:true});
    expect(sent).toHaveLength(0);
    await user.click(screen.getByLabelText("Export schließen"));
    expect(revoke).toHaveBeenCalledWith("blob:owner-test");
    expect(input).toHaveValue("");
    vi.unstubAllGlobals();
  });
  it("never fetches a handoff without owner action, surfaces inaccessible pages and permits a normal chat", async () => {
    const user=userEvent.setup();
    queueChat(request,"send");
    const prior=globalThis.fetch;
    vi.stubGlobal("fetch",vi.fn(async (url:string, init?:RequestInit)=>{
      if(String(url).endsWith("/media/export")) return Response.json({code:"PAGE_UNAVAILABLE"},{status:422});
      return prior(url,init);
    }));
    render(<StrictMode><Chat/></StrictMode>);
    await screen.findByRole("button",{name:"MP3 erstellen"});
    expect(exports()).toHaveLength(0);
    expect(sent).toHaveLength(0);
    await user.selectOptions(screen.getByRole("combobox",{name:"Zielformat"}),"m4a");
    await user.click(screen.getByRole("button",{name:"M4A erstellen"}));
    expect(await screen.findByRole("alert")).toHaveTextContent("direkten Dateilink");
    expect(sent).toHaveLength(0);
    await user.click(screen.getByRole("button",{name:"Im Chat fragen"}));
    await user.click(screen.getByRole("button",{name:"Senden"}));
    await waitFor(()=>expect(sent).toHaveLength(1));
    expect(exports()).toHaveLength(1);
  });
  it("replaces a failed link with an explicitly chosen private video, keeping the selected target without sending chat", async () => {
    const user=userEvent.setup();
    const prior=globalThis.fetch;
    vi.stubGlobal("fetch",vi.fn(async(url:string,init?:RequestInit)=>{
      if(String(url).endsWith("/media/export")) return Response.json({code:"NO_DIRECT_TRACK"},{status:422});
      return prior(url,init);
    }));
    render(<Chat/>);
    await user.click(screen.getByRole("button",{name:'Erstes Gespräch'}));
    await user.type(screen.getByRole("textbox",{name:"Nachricht an Lukas"}),request);
    await user.selectOptions(screen.getByRole("combobox",{name:"Zielformat"}),"m4a");
    await user.click(screen.getByRole("button",{name:"M4A erstellen"}));
    expect(await screen.findByRole("alert")).toHaveTextContent("direkte Datei");
    const picker=screen.getByLabelText("Eigenes Video auswählen");
    await user.upload(picker,new File(["test"],"clip.MOV",{type:"video/quicktime"}));
    const retry=await screen.findByRole("button",{name:"M4A erstellen"});
    expect(exports()).toHaveLength(1);
    expect(screen.getByRole("textbox",{name:"Nachricht an Lukas"})).toHaveValue("M4A");
    await user.click(retry);
    await waitFor(()=>expect(exports()).toHaveLength(2));
    expect(JSON.parse(String(exports()[1][1]?.body))).toEqual({authorized:true,format:"m4a",conversationId:51,attachmentId:88});
    expect(sent).toHaveLength(0);
  });
  it("uses only the selected unsent clip, handles missing sound and preserves the draft",async()=>{
    const user=userEvent.setup();
    const prior=globalThis.fetch;
    vi.stubGlobal("fetch",vi.fn(async(url:string,init?:RequestInit)=>{
      if(String(url).endsWith("/media/export")) return Response.json({code:"NO_AUDIO"},{status:422});
      return prior(url,init);
    }));
    const {container}=render(<Chat/>);
    await user.click(screen.getByRole("button",{name:'Erstes Gespräch'}));
    await user.upload(container.querySelector<HTMLInputElement>("input[type=file]")!,new File(["test"],"clip.MOV",{type:"video/quicktime"}));
    await screen.findByRole("combobox",{name:"Videoanalyse"});
    await user.type(screen.getByRole("textbox",{name:"Nachricht an Lukas"}),"als mp3{enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("keine Tonspur");
    expect(sent).toHaveLength(0);
    expect(exports()).toHaveLength(1);
    expect(JSON.parse(String(exports()[0][1]?.body))).toEqual({authorized:true,format:"mp3",conversationId:51,attachmentId:88});
    expect(screen.getByText("clip.MOV",{selector:"span"})).toBeVisible();
  });

  it("aborts an in-flight export, rejects a truncated retry and never submits a fallback chat",async()=>{
    const user=userEvent.setup();
    const prior=globalThis.fetch;
    let interrupted=false;
    vi.stubGlobal("fetch",vi.fn(async(url:string,init?:RequestInit)=>{
      if(!String(url).endsWith("/media/export"))return prior(url,init);
      if(!interrupted) return new Promise<Response>((_,reject)=>{
        init?.signal?.addEventListener("abort",()=>{interrupted=true;reject(new DOMException("Aborted","AbortError"));});
      });
      return new Response(new Uint8Array([0]),{headers:{"Content-Type":"audio/mpeg",
        "Content-Disposition":'attachment; filename="lukas-media.mp3"',"Content-Length":"5000"}});
    }));
    render(<Chat/>);
    await user.click(screen.getByRole("button",{name:'Erstes Gespräch'}));
    await user.click(screen.getByRole("textbox",{name:"Nachricht an Lukas"}));
    await user.paste(request);
    await user.click(screen.getByRole("button",{name:"MP3 erstellen"}));
    await user.click(screen.getByRole("button",{name:"Abbrechen"}));
    expect(interrupted).toBe(true);
    await user.click(await screen.findByRole("button",{name:"MP3 erstellen"}));
    expect(await screen.findByRole("alert")).toHaveTextContent("Entwurf");
    expect(screen.queryByRole("link",{name:/Datei sichern/})).toBeNull();
    expect(sent).toHaveLength(0);
  });
  it("offers a local share file only after a click and never runs suggestions for questions or denials",async()=>{
    const user=userEvent.setup();
    const share=vi.fn().mockResolvedValue(undefined);
    const prior=globalThis.fetch;
    vi.stubGlobal("URL",class extends URL{static createObjectURL=()=>"blob:fixture";static revokeObjectURL=vi.fn();});
    vi.stubGlobal("fetch",vi.fn(async(url:string,init?:RequestInit)=>{
      if(!String(url).endsWith("/media/export"))return prior(url,init);
      return new Response(new Uint8Array([1,2]),{headers:{"Content-Type":"audio/mpeg",
        "Content-Disposition":'attachment; filename="lukas-media.mp3"',"Content-Length":"2"}});
    }));
    Object.defineProperties(navigator,{share:{value:share,configurable:true},canShare:{value:()=>true,configurable:true}});
    try{
      render(<Chat/>);
      await user.click(screen.getByRole("button",{name:'Erstes Gespräch'}));
      const input=screen.getByRole("textbox",{name:"Nachricht an Lukas"});
      for(const text of ["Bitte nicht herunterladen","Erkläre MP3","How do I convert this to MP3?","Summarize this video"]){
        await user.click(input);
        await user.paste(text+" https://www.instagram.com/reel/example/");
        expect(screen.queryByRole("region",{name:"Medienexport"})).toBeNull();
        await user.clear(input);
      }
      await user.paste("https://www.tiktok.com/@studio/video/1234 Als mp3");
      await user.click(screen.getByRole("button",{name:"MP3 erstellen"}));
      const button=await screen.findByRole("button",{name:"Datei teilen"});
      expect(share).not.toHaveBeenCalled();
      await user.click(button);
      expect(share).toHaveBeenCalledTimes(1);
      expect(share.mock.calls[0][0].files[0].name).toBe("lukas-media.mp3");
      expect(sent).toHaveLength(0);
    }finally{
      Reflect.deleteProperty(navigator,"share");Reflect.deleteProperty(navigator,"canShare");vi.unstubAllGlobals();
    }
  });

  describe("Mobile media transfer", () => {
    const headers = {
      "Content-Type": "audio/mp4",
      "Content-Disposition": 'attachment; filename="lukas-media.m4a"',
      "Content-Length": "2",
    };
    const complete = () => {
      const response = new Response(new Uint8Array([1, 2]), { headers });
      // Keep Blob and File in the same realm as in a browser. Node 22's fetch
      // returns a native Blob which jsdom's File otherwise converts to text.
      response.blob = async () => new Blob([await response.arrayBuffer()], { type: headers["Content-Type"] });
      return response;
    };
    async function openClip(reply: (init?: RequestInit) => Promise<Response>, canShare = true) {
      const prior = globalThis.fetch;
      const create = vi.fn(() => "blob:checked");
      const revoke = vi.fn();
      const share = vi.fn().mockResolvedValue(undefined);
      vi.stubGlobal("URL", class extends URL {
        static createObjectURL = create;
        static revokeObjectURL = revoke;
      });
      vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) =>
        String(url).endsWith("/media/export") ? reply(init) : prior(url, init)));
      Object.defineProperties(navigator, {
        share: { value: share, configurable: true },
        canShare: { value: () => canShare, configurable: true },
      });
      const user = userEvent.setup();
      const { unmount } = render(<StrictMode><Chat /></StrictMode>);
      await user.click(screen.getByRole("button", { name: 'Erstes Gespräch' }));
      await user.upload(screen.getByTestId("input-files"), new File(["fixture"], "clip.MOV", {type:"video/quicktime"}));
      await screen.findByRole("combobox", { name: "Videoanalyse" });
      await user.type(screen.getByRole("textbox", { name: "Nachricht an Lukas" }), "M4A");
      const start = () => user.click(screen.getByRole("button", { name: "M4A erstellen" }));
      expect(exports()).toHaveLength(0);
      await start();
      return { user, share, create, revoke, start, unmount };
    }

    afterEach(() => {
      Reflect.deleteProperty(navigator, "share");
      Reflect.deleteProperty(navigator, "canShare");
      vi.unstubAllGlobals();
    });

    async function switchApps(whileHidden: () => void = () => {}) {
      const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
      try {
        await act(async () => {
          document.dispatchEvent(new Event("visibilitychange"));
          window.dispatchEvent(new Event("pagehide"));
          whileHidden();
        });
        visibility.mockReturnValue("visible");
        await act(async () => {
          document.dispatchEvent(new Event("visibilitychange"));
          for (const event of ["pageshow", "focus", "online"]) window.dispatchEvent(new Event(event));
        });
      } finally {
        visibility.mockRestore();
      }
    }

    it("reports missing M4A audio and keeps the same draft available for video export", async () => {
      const {user, create} = await openClip(async () => Response.json({code:"NO_AUDIO"}, {status:422}));
      expect(await screen.findByRole("alert")).toHaveTextContent("keine Tonspur");
      expect(create).not.toHaveBeenCalled();
      expect(screen.queryByLabelText("Eigenes Video auswählen")).toBeNull();
      await user.selectOptions(screen.getByRole("combobox", {name:"Zielformat"}), "mp4");
      expect(screen.getByRole("button", {name:"MP4 erstellen"})).toBeEnabled();
      expect(screen.getByText("clip.MOV", {selector:"span"})).toBeVisible();
      expect(exports()).toHaveLength(1);
      expect(sent).toHaveLength(0);
    });

    it("keeps one pending export across app switches and the file after cancelling Share", async () => {
      let finish!: (response: Response) => void;
      const {user, share, revoke, create} = await openClip(() => new Promise(resolve => { finish = resolve; }));
      await switchApps();
      expect(exports()).toHaveLength(1);
      expect(exports()[0][1]?.signal?.aborted).toBe(false);
      expect(create).not.toHaveBeenCalled();
      await act(async () => finish(complete()));
      const link = await screen.findByRole("link", { name: /Datei sichern/ });
      await switchApps();
      expect(share).not.toHaveBeenCalled();
      share.mockRejectedValueOnce(new DOMException("cancelled", "AbortError"));
      const button = screen.getByRole("button", { name: "Datei teilen" });
      await user.click(button);
      expect(screen.queryByRole("alert")).toBeNull();
      expect(link).toHaveAttribute("href", "blob:checked");
      expect(revoke).not.toHaveBeenCalled();
      await user.click(button);
      expect(share).toHaveBeenCalledTimes(2);
      expect(share.mock.calls[1][0].files).toEqual([
        expect.objectContaining({ name: "lukas-media.m4a", type: "audio/mp4", size: 2 }),
      ]);
      const shared: File = share.mock.calls[1][0].files[0];
      expect(Array.from(new Uint8Array(await shared.arrayBuffer()))).toEqual([1, 2]);
      expect(create).toHaveBeenCalledTimes(1);
      await user.click(screen.getByLabelText("Export schließen"));
      expect(revoke).toHaveBeenCalledExactlyOnceWith("blob:checked");
      expect(exports()).toHaveLength(1);
      expect(sent).toHaveLength(0);
    });

    it("retains the unsent draft after losing the body in background and retries only on tap", async () => {
      let stream!: ReadableStreamDefaultController<Uint8Array>;
      const body = new ReadableStream<Uint8Array>({
        start(controller) { stream = controller; controller.enqueue(new Uint8Array([1])); },
      });
      let first = true;
      const {start, create} = await openClip(async () => {
        if (!first) return complete();
        first = false;
        return new Response(body, {headers});
      }, false);
      expect(body.locked).toBe(true);
      await switchApps(() => stream.error(new TypeError("connection lost")));
      expect(await screen.findByRole("alert")).toHaveTextContent("Entwurf");
      expect(screen.getByRole("textbox", { name: "Nachricht an Lukas" })).toHaveValue("M4A");
      expect(screen.queryByRole("link", { name: /Datei sichern/ })).toBeNull();
      expect(create).not.toHaveBeenCalled();
      expect(exports()).toHaveLength(1);
      await start();
      expect(await screen.findByRole("link", { name: /Datei sichern/ })).toHaveAttribute("download", "lukas-media.m4a");
      expect(screen.queryByRole("button", { name: "Datei teilen" })).toBeNull();
      expect(exports()).toHaveLength(2);
      expect(exports()[1][1]?.body).toBe(exports()[0][1]?.body);
      expect(sent).toHaveLength(0);
    });

    it("discards a late response when the page is destroyed during an export", async () => {
      let finish!: (response: Response) => void;
      const {unmount, create} = await openClip(() => new Promise(resolve => { finish = resolve; }));
      unmount();
      expect(exports()[0][1]?.signal?.aborted).toBe(true);
      await act(async () => finish(complete()));
      expect(create).not.toHaveBeenCalled();
      expect(exports()).toHaveLength(1);
      expect(sent).toHaveLength(0);
    });

    it.each([206, 200])("refuses partial HTTP %i even if the body matches Content-Length", async status => {
      const {create, share} = await openClip(async () => new Response(new Uint8Array([1, 2]), {
        status, headers: status === 206 ? headers : { ...headers, "Content-Range": "bytes 0-1/500" },
      }));
      expect(screen.queryByRole("link", { name: /Datei sichern/ })).toBeNull();
      expect(screen.queryByRole("button", { name: "Datei teilen" })).toBeNull();
      expect(screen.getByRole("alert")).toHaveTextContent("Entwurf");
      expect(create).not.toHaveBeenCalled();
      expect(share).not.toHaveBeenCalled();
      expect(sent).toHaveLength(0);
    });
  });
});

it("keeps a model install command out of the conversation",async()=>{
  const user=userEvent.setup();
  render(<Chat/>);
  await user.click(screen.getByRole("button",{name:'Erstes Gespräch'}));
  const field=screen.getByRole("textbox",{name:"Nachricht an Lukas"});
  await user.type(field,"/modell https://huggingface.co/demo/test{Enter}");
  if (import.meta.env.VITE_PRIVATE_STUDIO === "1") {
    expect(await screen.findByLabelText("Modell-URL")).toHaveValue("https://huggingface.co/demo/test");
  } else {
    expect(await screen.findByText(/Dieser Befehl ist nicht verfügbar/)).toBeInTheDocument();
    expect(screen.queryByLabelText("Modell-URL")).toBeNull();
    expect(field).toHaveValue("/modell https://huggingface.co/demo/test");
  }
  expect(sent).toHaveLength(0);
});
