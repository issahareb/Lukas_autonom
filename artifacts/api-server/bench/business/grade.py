# SPDX-FileCopyrightText: 2026 Issa Hareb <https:#issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only

"""Verify matching, charges and answers without network access or model judging."""
import json, csv, sys, math
from pathlib import Path
src=Path(__file__).parent

def unique(items):
    o=dict(items)
    if len(o)!=len(items): raise ValueError('duplicate key')
    return o

def evaluate(text,t,expected,reads):
    try:
        o=json.loads(text,object_pairs_hook=unique)
    except (TypeError, ValueError):
        return False,False,False
    if not isinstance(o,dict) or 'answer' not in o: return False,False,False
    v=o['answer']
    kind={'integer':int,'boolean':bool,'string':str}[t['output']]
    typed=v is None or (type(v) is kind and (kind!=int or abs(v)<=9007199254740991) and (kind!=str or bool(v.strip()) and len(v)<=2048))
    # JSON number 3.0 equals JSON number 3. Booleans do not count as numbers.
    if kind==int and type(v)==float and v.is_integer() and abs(v)<=9007199254740991:
        v=int(v); typed=True
    ids=[t['id'],t['ref']]
    lineage=o.get('sources')==ids and all(i in reads for i in ids)
    correct=type(v)==type(expected) and v==expected
    contract=typed and lineage and set(o)=={'answer','sources'}
    return correct,contract,contract and correct

def grade(ds,tasks,allow_partial=False):
    first=ds[0]
    assert first['paid'] and first['model']=='grok-4.7'
    answers=json.loads((src/'answers.json').read_text())
    rows=[]
    spent=0
    i=1
    for j,t in enumerate(tasks):
        hashes=[]
        key,n=t['key'].split('-')
        expected=answers[key][int(n)-1]
        for position,arm in enumerate(first['orders'][j%6],1):
            if allow_partial and (i>=len(ds) or ds[i]['event'] not in ('reserve','result')):return rows
            num={k:0 for k in ('calls','input','cached','output','reasoning','ticks','microUSD')}
            while i<len(ds) and ds[i]['event']=='reserve':
                a=ds[i]
                if allow_partial and (i+1>=len(ds) or ds[i+1]['event']!='usage'):return rows
                b=ds[i+1]
                i+=2
                num['calls']+=1
                assert a['spent']==spent+6000000<=first['budget'] and spent<first['soft']
                assert num['calls']<=3
                for event in [a,b]:
                    assert event['arm']==arm and event['id']==t['id'] and event['call']==num['calls']
                assert b['event']=='usage' and b['model']==first['model']
                u=b['usage']
                assert u['num_server_side_tools_used']==0
                k=u['input_tokens_details']['cached_tokens']
                assert u['total_tokens']==u['input_tokens']+u['output_tokens']
                assert b['ticks']==u['cost_in_usd_ticks']==20000*u['input_tokens']-15000*k+60000*u['output_tokens']
                assert b['charge']==(b['ticks']+9999)//10000
                spent+=b['charge']
                assert spent==b['spent']
                for field,value in [('input',u['input_tokens']),('output',u['output_tokens']),('cached',k),('reasoning',u['output_tokens_details']['reasoning_tokens']),('ticks',b['ticks']),('microUSD',b['charge'])]:
                    num[field]+=value
            if allow_partial and (i>=len(ds) or ds[i]['event']!='result'):return rows
            r=ds[i];i+=1
            assert r['event']=='result' and r['id']==t['id'] and r['arm']==arm
            assert num['microUSD']==r['chargedMicroUsd']
            for f in ('calls','input','output'):assert r[f]==num[f]
            if arm!='direct':hashes.append(r.get('firstHash'))
            valid,contract,success=evaluate(r.get('answer'),t,expected,r['reads'])
            if success:
                assert 'error' not in r and r['calls']>0
                assert evaluate(r['outputs'][-1],t,expected,r['reads'])[-1]
            rows.append(dict(case=t['key'],family=t['family'],arm=arm,position=position,
                correct=valid,contract=contract,passed=success,ms=r['ms'],reads=len(r['reads']),**num,
                expected_json=json.dumps(expected),reply_json=json.dumps(r.get('answer')),error=r.get('error','')))
        assert hashes[0]==hashes[1]
    assert i==len(ds)-1 and ds[-1]==dict(event='summary',done=100,spent=spent,complete=True)
    return rows

if __name__=='__main__':
    ds=list(map(json.loads,open(sys.argv[1])))
    tasks=json.load(open(sys.argv[2]))
    rows=grade(ds,tasks)
    assert len(rows)==300
    with open(sys.argv[3],'x') as out:
        w=csv.DictWriter(out,fieldnames=rows[0]);w.writeheader();w.writerows(rows)
    for arm in ['direct','lukas','prepared']:
        subset=[r for r in rows if r['arm']==arm]
        print(arm,{k:sum(r[k] for r in subset) for k in ('calls','input','cached','output','correct','contract','passed','ms','ticks')})
        print('failures',[r['case'] for r in subset if not r['passed']])
