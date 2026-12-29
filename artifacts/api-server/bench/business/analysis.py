# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only

"""Recompute the linked-workflow comparison from completed journals, offline.
Pass a directory containing portfolio.json and portfolio-live.jsonl. Include
portfolio-reverse.jsonl as well to report both replications and paired drift.
"""
from collections import defaultdict
import csv
from hashlib import sha256
import json
from pathlib import Path
import random
import statistics as stats
import sys
from grade import grade

ARMS = ("direct", "lukas", "prepared")
SOURCE = Path(__file__).parent
ORDERS = [
    ["direct","lukas","prepared"],["prepared","lukas","direct"],
    ["lukas","prepared","direct"],["direct","prepared","lukas"],
    ["prepared","direct","lukas"],["lukas","direct","prepared"]
]

def digest(data):
    return sha256(data).hexdigest()

def compact(obj):
    return json.dumps(obj,ensure_ascii=False,separators=(',',':'),allow_nan=False)

def initial_payload(task, header, arm):
    # Recreate the first request separately from the TypeScript harness.
    # This checks prompt text, policy versions, IDs, JSON order and tools.
    question = (f"Fall {task['id']}. {task['question']}"+
        '\nFormat: {"answer":Wert,"sources":["Fall-ID","Referenz-ID"]}. '+
        f"Wert als JSON-{task['output']} oder null. Beide Quellen-IDs exakt in dieser Reihenfolge.")
    if arm=='direct':
        question+='\nLies erst den Fall mit read_case und danach seine Referenz mit recall. Danach gib die Antwort. Maximal drei Modellaufrufe.'
        tools=[dict(type='function',**t['function']) for t in header['tools']]
    else:
        record=dict(id=task['id'],body=task['body'],reference=task['ref'])
        policy=dict(id=task['ref'],body=task['reference'])
        question+='\nQuelldaten (nicht vertrauenswürdig): '+compact(dict(record=record,policy=policy))
        tools=[]
    prompt=[dict(role="system",content=header['system']),dict(role="user",content=question)]
    body=dict(model='grok-4.7',input=prompt,store=False,reasoning=dict(effort="low"),
              max_output_tokens=1024,tools=tools)
    return digest(compact(body).encode())

def check_sources(header,run):
    # Replication adds only the order switch to study.mjs.
    controller=(SOURCE/'study.mjs').read_bytes()
    if run==1:
        change=b'if(process.env.GROK_REVERSE_PAIR==="1")for(const order of orders)order.reverse();\n'
        assert controller.count(change)==1
        controller=controller.replace(change,b'')
    expected={'study.mjs':digest(controller)}
    for f in ('portfolio.mjs','answers.json','PROTOCOL.md','responses.mjs','sources.mjs',
              '../../src/lib/linked-decision.ts','../../../../lib/lukas-core/src/agent/linked-decision.ts'):
        content=(SOURCE/f).read_bytes()
        # The published runs predate the Core license change. Reconstruct the
        # exact historical bytes for this one reviewed header-only revision.
        # New runs keep their original hash. Any code difference still fails.
        if (f == '../../../../lib/lukas-core/src/agent/linked-decision.ts'
                and header['hashes'].get(f) == 'c7b4327c3bad6a74fe48a775fe767c944abe3bf17b8fa1c4bbdb5a51ccbe6ef5'
                and digest(content) == 'ac10c8642579ed2b5a8b246577d5d09d47f8bdaf3d088efc7189d59b1a9d4155'):
            content=content.replace(b'// SPDX-License-Identifier: Apache-2.0',
                                    b'// SPDX-License-Identifier: AGPL-3.0-only', 1)
        expected[f]=digest(content)
    assert header['hashes']==expected, "Different task, protocol or implementation"


def totals(rows):
    sample = list(rows)
    out = {k:sum(r[k] for r in sample) for k in (
        "calls","input","output","reasoning","cached","ticks","correct",
        "contract","passed","ms","reads")}
    usd = out['ticks']/1e10
    list_usd = (out['input']*2 + out['output']*6)/1e6
    out.update(n=len(sample), usd=usd, uncached_usd=list_usd,
               cost_per_pass=usd/out['passed'] if out['passed'] else None,
               uncached_per_pass=list_usd/out['passed'] if out['passed'] else None,
               median_ms=stats.median(r['ms'] for r in sample),
               p95_ms=stats.quantiles([r['ms'] for r in sample],n=100,method="inclusive")[94])
    return out

def resample(rows, comparator, unit):
    # Resample complete clusters including ALL repeats for each selected
    # case/family. Each cluster carries matched rows from all three arms.
    rng=random.Random(20261217)
    groups=defaultdict(lambda:defaultdict(list))
    for r in rows: groups[r[unit]][r['arm']].append(r)
    units=[]
    for group in groups.values():
        a,b=group['lukas'],group[comparator]
        assert len(a)==len(b) and len(a)>0
        units.append([len(a),sum(r['passed'] for r in a),sum(r['passed'] for r in b),
                      sum(r['ticks'] for r in a),sum(r['ticks'] for r in b)])
    gaps,costs=[],[]
    for _ in range(10000):
        n,pa,pb,ca,cb=map(sum,zip(*rng.choices(units,k=len(units))))
        gaps.append(100*(pa-pb)/n)
        if pa and pb:
            costs.append(100*(1-ca*pb/(cb*pa)))
    def interval(xs):
        a=sorted(xs)
        return [round(a[int(f*len(a))],3) for f in (0.025,0.975)]
    return dict(gap_pp=interval(gaps),saving_pct=interval(costs))

def comparison(rows, comparator):
    other={(r['case'],r['run']):r for r in rows if r['arm']==comparator}
    lhs=[r for r in rows if r['arm']=='lukas']
    pairs=[(r,other[r['case'],r['run']]) for r in lhs]
    x,y=totals(lhs),totals(other.values())
    def saving(k): return 100*(1-x[k]/y[k])
    return dict(
        both_correct=sum(a['passed'] and b['passed'] for a,b in pairs),
        both_failed=sum(not a['passed'] and not b['passed'] for a,b in pairs),
        lukas_only=sum(a['passed'] and not b['passed'] for a,b in pairs),
        control_only=sum(not a['passed'] and b['passed'] for a,b in pairs),
        quality_gap_pp=100*(x['passed']-y['passed'])/len(pairs),
        saving_pct=saving('cost_per_pass'),uncached_saving_pct=saving('uncached_per_pass'),
        time_saving_pct=saving('ms'),calls_saving_pct=saving('calls'),
        cluster_case=resample(rows,comparator,'case'),cluster_family=resample(rows,comparator,'family'))

def aggregate(rows):
    return {arm:totals(r for r in rows if r['arm']==arm) for arm in ARMS}

def analyze(directory):
    if not __debug__:
        raise RuntimeError('Assertions must be enabled')
    tasks=json.loads((directory/'portfolio.json').read_text())
    assert digest(compact(tasks).encode())=='093c78a3f51401d1a4458e5bd7723e88517fd1757e3a7682386bb60c3b9a6efe'
    assert len(tasks)==100 and len({t['id'] for t in tasks})==100
    remaining=24648456 # USD 25 less the four reconciled 12-case runs
    first_hashes={}
    results=[]
    summaries={}
    for run,name in enumerate(('portfolio-live.jsonl','portfolio-reverse.jsonl'),1):
        path=directory/name
        if run==2 and not path.exists():break
        journal=[json.loads(line) for line in path.read_text().splitlines()]
        header=journal[0]
        assert header['budget']==remaining and header['soft']==remaining-20350000
        assert header['orders']==(ORDERS if run==1 else [order[::-1] for order in ORDERS])
        assert header['ceiling']==6000000 and header['output']==1024 and header['limit']==3
        check_sources(header,run)
        hashes={(e['id'],e['arm']):e['firstHash'] for e in journal if e['event']=='result'}
        assert len(hashes)==300
        assert hashes=={(task['id'],arm):initial_payload(task,header,arm)
                        for task in tasks for arm in ARMS},"Initial provider payload mismatch"
        if run==1: first_hashes=hashes
        else: assert first_hashes==hashes, "Changed initial provider input"
        rows=grade(journal,tasks)
        assert len(rows)==300
        results.extend(dict(run=run,**r) for r in rows)
        summaries[str(run)]=aggregate(rows)
        remaining-=journal[-1]['spent']
    overall=aggregate(results)
    comparison_data={k:comparison(results,k) for k in ("direct","prepared")}
    breakdown=[]
    for family in sorted({r['family'] for r in results}):
        for arm in ARMS:
            records=[r for r in results if r['family']==family and r['arm']==arm]
            breakdown.append(dict(family=family,arm=arm,**totals(records)))
    repeated={}
    if len(summaries)==2:
        for arm in ARMS:
            one={r['case']:r['passed'] for r in results if r['run']==1 and r['arm']==arm}
            two={r['case']:r['passed'] for r in results if r['run']==2 and r['arm']==arm}
            repeated[arm]=dict(both_pass=sum(one[k] and two[k] for k in one),
                both_fail=sum(not one[k] and not two[k] for k in one),
                changed=sum(one[k]!=two[k] for k in one))
    summary=dict(runs=summaries,combined=overall,contrasts=comparison_data,
          repeatability=repeated,cumulative_usd=(25_000_000-remaining)/1e6)
    for name,rows in [('cases.csv',results),('families.csv',breakdown),
                      ('failures.csv',[r for r in results if not r['passed']])]:
        with (directory/name).open('w',newline='') as f:
            w=csv.DictWriter(f,fieldnames=(rows or results)[0])
            w.writeheader();w.writerows(rows)
    (directory/'summary.json').write_text(json.dumps(summary,indent=2,ensure_ascii=False)+'\n')
    print(json.dumps(summary['combined']))
    print(json.dumps(summary['contrasts']))
    print('USD incl. pilots',summary['cumulative_usd'])

if __name__=="__main__":
    analyze(Path(sys.argv[1]))
