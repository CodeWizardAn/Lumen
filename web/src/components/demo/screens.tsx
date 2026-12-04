import { Mark, Note } from "@/components/demo/mark";

export type ScreenProps = { on: boolean; inserted?: string };

function Label({ x, y, children, className = "" }: { x: number; y: number; children: React.ReactNode; className?: string }) {
  return (
    <span className={`absolute text-[22px] font-medium text-[#1d1d1f] ${className}`} style={{ left: x, top: y }}>
      {children}
    </span>
  );
}

export function MathsScreen({ on }: ScreenProps) {
  return (
    <div className="absolute inset-0 bg-[#fbfaf5] text-[#1d1d1f] [background-image:repeating-linear-gradient(transparent_0,transparent_33px,rgba(91,124,240,0.14)_33px,rgba(91,124,240,0.14)_34px)]">
      <p className="absolute left-12 top-7 text-[15px] font-semibold tracking-[0.12em] text-black/35">MATHS · WORKSHEET 4</p>
      <p className="absolute left-12 top-[74px] w-[680px] text-[25px] leading-[36px]">
        3. In triangle ABC, ∠A = 52° and ∠B = 71°.
        <br />
        <Mark kind="underline" on={on} delay={0.1}>
          Find ∠C.
        </Mark>
      </p>
      <svg className="absolute inset-0" width="800" height="500" viewBox="0 0 800 500" aria-hidden="true">
        <polygon points="360,430 680,430 582,146" fill="rgba(91,124,240,0.07)" stroke="#1d1d1f" strokeWidth="3" strokeLinejoin="round" />
        <path d="M396 430 A36 36 0 0 0 382.2 401.6" fill="none" stroke="#1d1d1f" strokeWidth="2" />
        <path d="M644 430 A36 36 0 0 1 668.3 396" fill="none" stroke="#1d1d1f" strokeWidth="2" />
      </svg>
      <Label x={332} y={436}>A</Label>
      <Label x={692} y={436}>B</Label>
      <Label x={574} y={104}>C</Label>
      <Label x={404} y={396} className="text-[19px]">52°</Label>
      <Label x={596} y={394} className="text-[19px]">71°</Label>
      <Label x={574} y={170} className="text-[28px] font-semibold">
        <Mark kind="circle" on={on} delay={0.55}>
          ?
        </Mark>
      </Label>
      <Note on={on} delay={1.1} className="left-12 top-[176px] text-[38px] text-[#1d1d1f]">
        180 − 52 − 71 = 57°
      </Note>
    </div>
  );
}

const CODE: [number, React.ReactNode][] = [
  [8, <><span className="text-[#ff7ab2]">export function</span> <span className="text-[#6bdfff]">UserList</span>{"({ users }) {"}</>],
  [9, <>{"  "}<span className="text-[#ff7ab2]">const</span>{" [query, setQuery] = "}<span className="text-[#6bdfff]">useState</span>{'("");'}</>],
  [10, ""],
  [11, <>{"  "}<span className="text-[#ff7ab2]">const</span>{" rows = "}</>],
  [12, <>{"    <Row key={u.id} user={u} />"}</>],
  [13, "  ));"],
  [14, ""],
  [15, <>{"  "}<span className="text-[#ff7ab2]">return</span>{" <ul>{rows}</ul>;"}</>],
  [16, "}"],
];

export function CodeScreen({ on }: ScreenProps) {
  return (
    <div className="absolute inset-0 bg-[#1c1c22] font-mono text-[15px] text-[#e8e8ee]">
      <div className="absolute inset-x-0 top-0 flex h-10 items-end gap-1 bg-[#15151a] px-3">
        <span className="rounded-t-lg bg-[#1c1c22] px-4 py-2 text-[13px] text-white/80">UserList.jsx</span>
        <span className="px-4 py-2 text-[13px] text-white/35">api.js</span>
      </div>
      {CODE.map(([n, line], i) => (
        <div key={n} className="absolute left-0 flex h-[30px] items-center whitespace-pre" style={{ top: 62 + i * 30 }}>
          <span className="w-[56px] pr-4 text-right text-white/30">{n}</span>
          {n === 11 ? (
            <span>
              {line}
              <Mark kind="circle" on={on} delay={0.5}>
                <span className="text-[#ffd479]">users</span>
              </Mark>
              {".map((u) => ("}
            </span>
          ) : (
            <span>{line}</span>
          )}
        </div>
      ))}
      <Note on={on} delay={1.0} className="left-[480px] top-[118px] text-[30px] text-[#ffd479]">
        undefined on first render
      </Note>
      <div className="absolute inset-x-0 bottom-0 h-[118px] border-t border-[#ff5f57]/40 bg-[#2a1518] px-6 py-4 text-[14.5px] leading-6">
        <p className="text-[#ff8a84]">TypeError: Cannot read properties of undefined (reading &apos;map&apos;)</p>
        <p className="text-white/45">&nbsp;&nbsp;at UserList (UserList.jsx:11)</p>
        <p className="text-white/30">&nbsp;&nbsp;at renderWithHooks (react-dom.development.js)</p>
      </div>
    </div>
  );
}

export function EmailScreen({ on, inserted }: ScreenProps) {
  return (
    <div className="absolute inset-0 bg-white text-[#1d1d1f]">
      <div className="absolute inset-x-0 top-0 flex h-11 items-center gap-2 border-b border-black/8 bg-[#f6f6f8] px-5 text-[13px] text-black/45">
        <span className="size-2.5 rounded-full bg-black/12" />
        Inbox · 3 unread
      </div>
      <p className="absolute left-14 top-[68px] text-[27px] font-semibold">Re: Product sync</p>
      <div className="absolute left-14 top-[116px] flex items-center gap-3">
        <span className="grid size-10 place-items-center rounded-full bg-[#5b7cf0] text-[17px] font-semibold text-white">N</span>
        <div className="leading-tight">
          <p className="text-[17px] font-semibold">Neha Kapoor</p>
          <p className="text-[14px] text-black/45">to me · 9:41 AM</p>
        </div>
      </div>
      <div className="absolute left-14 top-[178px] w-[640px] text-[22px] leading-[36px]">
        <p>Hi,</p>
        <p>
          Can we move tomorrow&apos;s sync to{" "}
          <Mark kind="highlight" on={on} delay={0.3}>
            Thursday 4 PM
          </Mark>
          ?
        </p>
        <p>Let me know if that works for you.</p>
        <p className="mt-2 text-black/60">Thanks, Neha</p>
      </div>
      <div className="absolute inset-x-14 bottom-8 h-[112px] rounded-2xl border border-black/12 bg-[#fafafb] p-4 text-[18px] leading-7 text-black/75">
        {inserted ? <p className="whitespace-pre-line">{inserted}</p> : <p className="text-black/30">Write a reply…</p>}
      </div>
    </div>
  );
}
