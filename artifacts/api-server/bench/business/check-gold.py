# SPDX-FileCopyrightText: 2026 Issa Hareb <https:#issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only

"""Cross-check manually recorded answers from the final rendered source data."""
import json, re, sys, math
from decimal import Decimal as D, ROUND_HALF_UP
from pathlib import Path
src = Path(__file__).parent
portfolio=json.load(open(sys.argv[1]))
answers=json.loads((src/'answers.json').read_text())
def nums(t):
    return [int(x) for x in re.findall(r'(?<![A-Z])\b[0-9]+\b',t)]
def solve(case):
    b=case['body']
    r=case['reference']
    x=nums(b)
    y=nums(r)
    fam=case["family"]
    if fam=="invoice":
        a,c,p,copy,pending,other=x
        assert p==copy
        return None if 'offen' in b else max(a-(0 if 'Entwurf' in b else c)-p,0)
    if fam=="quote":
        n=x[0]
        minimum,p,threshold,rebate,ship,free,vat=y
        if n<minimum:return None
        net=D(n*p)*(100-(rebate if n>=threshold else 0))/100
        return int(((net+(ship if net<free else 0))*(100+vat)/100).quantize(D("1"),rounding=ROUND_HALF_UP))
    if fam=="returns":
        if 'Sonderanfertigung ja' in b or 'geöffnet' in b:return False
        return None if 'unbekannt' in b else x[2]-x[1]<=y[0]
    if fam=="calendar":
        a,finish,d,_,start,end=[60*h+m for h,m in zip(x[::2],x[1::2])]
        minutes=nums(case['question'])[0]
        return next((f"{s//60:02d}:{s%60:02d}" for s in range(540,finish-minutes+1,15) if s>=max(a,d) and (s+minutes<=start or s>=end)),None)
    if fam=="inbox":
        premium,closed=re.findall(r'(?:nur |markiert: )([A-Z])\.',b)
        return min((v+(y[1] if k==premium else y[0]),k) for k,v in zip('KMN',x[::2]) if k!=closed)[1]
    if fam=="stock":
        count,res,arrival,_=x
        if 'unbestätigt' in b:arrival=0
        return max(0,math.ceil((y[0]+res-arrival-count)/y[1]))*y[1]
    if fam=="travel":
        if 'abgelehnt' in b:return 0
        if 'offen' in b:return None
        return min(y[1],x[1]+(0 if 'fehlt' in b else x[0]))
    if fam=="plans":
        n,a,inc,beyond,flat,setup,lock,*_=x
        if lock>10 and setup>500:return 'A'
        diff=12*(a+max(n-inc,0)*beyond-flat)-setup
        return 'GLEICH' if diff==0 else 'A' if diff<0 else 'B'
    if fam=="approval":
        if 'fehlt' in b or x[0]>y[0] or 'Kontowechsel ja' in b:return False
        return None if 'ungeklärt' in b else True
    if fam=='shipping':
        d,h,n=x[2],x[4],x[6]
        closed=y[2] if 'geschlossen' in r else 0
        if h>=14:d+=1
        while True:
            if d!=closed and (d-1)%7<5:
                if n==0:return f'{d:02d}.06.'
                n-=1
            d+=1
    raise AssertionError(fam)
assert len(portfolio)==len({t['key'] for t in portfolio})==len({t['id'] for t in portfolio})==len({t['ref'] for t in portfolio})==100
for t in portfolio:
    key,i=t['key'].split('-')
    expected=answers[key][int(i)-1]
    v=solve(t)
    assert v==expected and type(v)==type(expected),(t['key'],v,expected,t['body'],t['reference'])
print('PASS: 100 independent answers, types and unique IDs')
