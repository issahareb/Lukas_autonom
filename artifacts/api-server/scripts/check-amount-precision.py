# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only


"""Compare the integer implementation with Decimal on synthetic records.
Run from the root of a locked workspace with node and tsx installed.
The test does not send anything to a model or use a payment provider.
"""
from decimal import Decimal as D, ROUND_HALF_UP, getcontext
from pathlib import Path
import json
from random import Random
import os
import subprocess

if not __debug__:
    raise RuntimeError("Enable assertions")
getcontext().prec = 50
rng = Random(2601217)
samples, expected = [], []
for _ in range(5000):
    q = rng.randrange(1, 2001)
    unit = rng.randrange(1, 250001)
    discount_rate = rng.randrange(10001)
    step = rng.choice([q, q+1, 1, rng.randrange(1, 2001)])
    minimum = rng.choice([1, 1, 1, q, q+1])
    tax_rate = rng.choice([0, 700, 1900, rng.randrange(10001)])
    goods = D(q * unit)
    if q >= step:
        goods -= goods * D(discount_rate) / 10000
    free = rng.choice([None, 0, int(goods), int(goods)+1, rng.randrange(500000)])
    ship = rng.randrange(5001)
    base = goods + (ship if free is None or goods < free else 0)
    gross = base + base * D(tax_rate) / 10000
    cents = int(gross.quantize(D('1'), rounding=ROUND_HALF_UP))
    samples.append([dict(kind="quote-v1", currency="EUR", sku="A", quantity=q),
                    dict(kind="price-v1", currency="EUR", sku="A", unitNetCents=unit, minimumQuantity=minimum,
                         discountFrom=step, discountBps=discount_rate, shippingNetCents=ship, freeAtNetCents=free, taxBps=tax_rate)])
    expected.append(dict(cents=cents,reason="calculated") if q >= minimum else
                    dict(cents=None,reason="insufficient-quantity"))
for _ in range(5000):
    approval = rng.choice(["approved"]*8 + ["pending", "denied"])
    missing = rng.choice(["exclude","review"])
    cap = rng.randrange(500000)
    lines = [dict(id=str(n), cents=rng.randrange(200000),
                  evidence=rng.choice(["verified"]*4+["private","rejected","missing","pending"]))
             for n in range(rng.randrange(1,13))]
    states = {x["evidence"] for x in lines}
    amount = min(sum(x["cents"] for x in lines if x["evidence"] == "verified"), cap)
    possibilities = [
        (approval=="denied",0,"denied"),
        (approval=="pending",None,"approval-pending"),
        ("pending" in states,None,"evidence-pending"),
        ("missing" in states and missing=="review",None,"missing-evidence"),
        (True,amount,"calculated")]
    value,reason = next((v,why) for cond,v,why in possibilities if cond)
    samples.append([dict(kind="expense-v1",currency="EUR",approval=approval,lines=lines),
                    dict(kind="expense-rule-v1",currency="EUR",limitCents=cap,missingEvidence=missing)])
    expected.append(dict(cents=value,reason=reason))
script=Path(__file__).with_name("check-amount-review.mjs")
run=subprocess.run(["node","--import","tsx",str(script),"--generated"],check=True,timeout=60,
                   input=json.dumps(samples),capture_output=True,text=True,
                   env={k:os.environ[k] for k in ("PATH","HOME","TMPDIR","LANG") if k in os.environ})
actual=json.loads(run.stdout)
assert len(actual)==len(expected)==10000
for i,(a,b) in enumerate(zip(actual,expected)):
    assert type(a["cents"]) is type(b["cents"]) and a==b, (i,a,b)
print(json.dumps(dict(seed=2601217,quote=5000,expense=5000,passed=len(expected),
                      numeric=sum(v["cents"] is not None for v in expected),
                      held=sum(v["cents"] is None for v in expected),providerCalls=0)))
