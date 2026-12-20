# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only


"""Audit the four short pilots independently of the larger linked case study."""
import csv
import json
from pathlib import Path
import sys
from analysis import totals, digest, compact, SOURCE
from grade import unique

def audit(directory):
    if not __debug__:
        raise RuntimeError("Run with Python assertions enabled")
    cases=json.loads((directory/'cases.json').read_text())
    assert len(cases)==len({t['id'] for t in cases})==12
    assert digest((directory/'cases.json').read_bytes())=='1778319ba461f3ac671f371d578cbbd6d08dcffd26fd7ea168f3a34ec388a2fa'
    results=[]
    by_run={}
    remaining=25_000_000
    arms=['direct','lukas']
    for run in range(1,5):
        log=directory/('r%d.jsonl'%run)
        journal=[json.loads(line,object_pairs_hook=unique) for line in log.read_text().splitlines()]
        header=journal[0]
        assert header['event']=='protocol' and header['paid'] and header['model']=='grok-4.7'
        assert header['budget']==remaining and header['ceiling']==6_000_000
        assert header['output']==1024 and header['attempts']==2
        assert header.get('reverse',False)==(run in (2,4))
        assert header['suite']==digest((SOURCE/'cases.mjs').read_bytes())
        if run==1:
            system,tools=header['system'],header['tools']
        assert header['system']==system and header['tools']==tools
        i=1
        spent=0
        for n,t in enumerate(cases):
            order=arms if (n+run-1)%2==0 else arms[::-1]
            for position,arm in enumerate(order,1):
                counts=dict(calls=0,input=0,output=0,cached=0,reasoning=0,ticks=0,microUSD=0)
                while journal[i]['event']=='reserve':
                    reserve,receipt=journal[i:i+2]
                    i+=2
                    counts['calls']+=1
                    assert counts['calls']<=2
                    assert reserve['spent']==spent+6_000_000<=remaining
                    for event in (reserve,receipt):
                        assert (event['id'],event['arm'],event['call'])==(t['id'],arm,counts['calls'])
                    assert receipt['event']=='usage' and receipt['model']=='grok-4.7'
                    usage=receipt['usage']
                    assert usage['num_server_side_tools_used']==0
                    a,b=usage['input_tokens'],usage['output_tokens']
                    cached=usage['input_tokens_details']['cached_tokens']
                    assert a+b==usage['total_tokens'] and 0<=cached<=a
                    ticks=20_000*a-15_000*cached+60_000*b
                    charge=(ticks+9999)//10_000
                    assert 0<charge<=6_000_000
                    assert ticks==receipt['ticks']==usage['cost_in_usd_ticks'] and charge==receipt['charge']
                    spent+=charge
                    assert spent==receipt['spent']
                    for key,v in dict(input=a,output=b,reasoning=usage['output_tokens_details']['reasoning_tokens'],
                                      ticks=ticks,microUSD=charge,cached=cached).items():
                        counts[key]+=v
                r=journal[i]
                i+=1
                assert r['event']=='result' and r['id']==t['id'] and r['arm']==arm
                assert counts['microUSD']==r['chargedMicroUsd']
                assert all(counts[k]==r[k] for k in ('calls','input','output'))
                try:
                    answer=json.loads(r.get('answer'),object_pairs_hook=unique)
                except (TypeError,ValueError):
                    answer=None
                expected=t['expected']
                contract=isinstance(answer,dict) and set(answer)=={'answer'} and r['reads']>0 and 'error' not in r
                passed=contract and answer['answer']==expected and type(answer['answer']) is type(expected)
                assert passed==r['success']
                results.append(dict(run=run,case=t['id'],arm=arm,position=position,reads=r['reads'],ms=r['ms'],
                      passed=passed,correct=passed,contract=contract,expected_json=compact(expected),
                      reply_json=compact(r.get('answer')),error=r.get('error',''),**counts))
        end=journal[i]
        assert i==len(journal)-1 and end['event']=='summary' and end['complete'] and end['pairs']==12
        by_run[run]={arm:totals(r for r in results if r['run']==run and r['arm']==arm) for arm in arms}
        for arm,computed in by_run[run].items():
            recorded=end[arm]
            assert computed['passed']==recorded['solved'] and computed['ms']==recorded['totalMs']
            assert computed['ticks']==recorded['chargedMicroUsd']*10000
        remaining-=spent
    assert remaining==24_648_456
    combined={arm:totals(r for r in results if r['arm']==arm) for arm in arms}
    data=dict(runs=by_run,combined=combined,spent_micro_usd=25_000_000-remaining)
    with (directory/'pilots.csv').open('w',newline='') as f:
        writer=csv.DictWriter(f,fieldnames=results[0])
        writer.writeheader()
        writer.writerows(results)
    (directory/'pilots.json').write_text(json.dumps(data,indent=2,ensure_ascii=False)+'\n')
    print("Verified 4 pilot runs:",data['spent_micro_usd']/1e6,"USD")
    return data

if __name__=="__main__":
    audit(Path(sys.argv[1]))
