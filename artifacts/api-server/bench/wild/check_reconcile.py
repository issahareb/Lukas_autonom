# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Exercise the offline ledger comparison with synthetic service receipts."""
import csv
from hashlib import sha256
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory

from reconcile import HEADER, compare, read_csv


def key(i):
    return sha256(("synthetic-"+str(i)).encode()).hexdigest()


def write(path,rows):
    with path.open("w",newline="") as stream:
        writer=csv.writer(stream)
        writer.writerow(HEADER)
        writer.writerows(rows)


def run(first,second,count,exit_code):
    result=subprocess.run([sys.executable,"-B",str(Path(__file__).with_name("reconcile.py")),
                           str(first),str(second),"--expected-count",str(count)],text=True,
                          check=False,capture_output=True,timeout=15)
    assert result.returncode==exit_code
    for marker in (key(0),key(1),"PRIVATE-TEST"):
        assert marker not in result.stdout+result.stderr
    return json.loads(result.stdout) if result.stdout else None


if __name__=="__main__":
    with TemporaryDirectory() as temp:
        first,second,link=[Path(temp)/name for name in ("first","second","link")]
        rows=[[key(i),1000+i,10,22,"0.00123"] for i in range(2092)]
        write(first, rows)
        write(second, rows[::-1])
        same=run(first,second,len(rows),0)
        assert same["fully_matched"] and same["unique_pairs"]==2092
        assert same["local"]["all"]["reported_usd"]=="2.57316"
        assert not run(first,second,len(rows)+1,3)["expected_pairs"]
        write(first,[rows[0],rows[1],rows[1],rows[2],["",1,0,0,"0"]])
        write(second,[rows[1],rows[0],rows[3]])
        split=run(first,second,5,3)
        assert split["unique_pairs"]==split["duplicated_keys"]==1
        assert split["local"]["ambiguous"]["rows"]==2 and split["proxy"]["ambiguous"]["rows"]==1
        assert split["local"]["no_id"]["rows"]==1 and split["local"]["unmatched"]["rows"]==1
        assert split["proxy"]["unmatched"]["rows"]==1 and split["pair_mismatches"]["usd"]==0
        write(first,[rows[0],rows[1]])
        write(second,[[key(0),1001,0,20,"0.00122"],[key(1),1000,20,24,"0.00124"]])
        diff=run(first,second,2,3)
        assert diff["local_minus_proxy_usd"]=="0.00000" and all(v==2 for v in diff["pair_mismatches"].values())
        write(first,[[key(0),61791100,0,526025,""]])
        write(second,[[key(0),61791100,"",526025,"71.25"]])
        report=run(first,second,1,3)
        assert report["local_minus_proxy_usd"] is None and report["reference_minus_proxy_usd"]=="4.919256"
        assert report["pair_unknown"]["cache_tokens"]==report["pair_unknown"]["usd"]==1
        assert report["local"]["all"]["reference_uncached_usd"]=="76.169256"
        write(first,[[key(0),None,None,9,"0.1"]])
        assert compare(read_csv(first),read_csv(second))["reference_minus_proxy_usd"] is None
        for invalid in (["PRIVATE-TEST",1,0,0,1],[key(0),1,2,0,0],[key(0),-1,0,0,0],
                        [key(0),1,0,0,"nan"],[key(0),1,0,0,"-1"],[key(0),1,0],[]):
            write(first,[invalid])
            assert run(first,second,1,2) is None
        write(first,[rows[0]])
        link.symlink_to(second)
        assert run(first,link,1,2) is None
        assert run(second,second,1,2) is None
    print("PASS ledger integrity, 2092 synthetic receipt pairs, duplicates, missing IDs, unknown amounts, offsetting differences and invalid records")
