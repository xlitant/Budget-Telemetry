"""Reference validator: python validate_export.py path/to/export.json"""
import sys, json, hashlib, collections, pathlib
from jsonschema import Draft202012Validator, FormatChecker
root=pathlib.Path(__file__).resolve().parent
load=lambda p:json.loads(pathlib.Path(p).read_text(encoding='utf-8'))
schema=load(root/'transaction_schema.json'); data=load(sys.argv[1]); Draft202012Validator(schema,format_checker=FormatChecker()).validate(data)
def check(condition,message):
    if not condition: raise ValueError(message)
registry=load(root/'categories.json'); cat={c['id']:(g['id'],g['expense_type']) for g in registry['groups'] for c in g['categories']}
accounts={a['id'] for a in data['accounts']}; sources={s['id']:s for s in data['sources']}; rows=data['transactions']; ids=set(); refs=set(); bankids=set()
check(len(accounts)==len(data['accounts']) and len(sources)==len(data['sources']),'Duplicate account or source ID')
check(data['period']['start']<=data['period']['end'],'Invalid period')
for s in sources.values(): check(s['account_id'] in accounts,'Unknown source account')
for r in rows:
    tid=r['transaction_id']; check(tid not in ids,'Duplicate transaction ID: '+tid); ids.add(tid)
    check(r['account_id'] in accounts,'Unknown account'); check(data['period']['start']<=r['transaction_date']<=data['period']['end'],'Out-of-period date')
    key=[r['account_id'],r['transaction_date'],' '.join(r['raw_description'].upper().split()),r['amount_minor'],r['currency'],r['transaction_type']]
    fp=hashlib.sha256(json.dumps(key,ensure_ascii=False,separators=(',',':')).encode()).hexdigest(); check(fp==r['fingerprint'] and tid==f'txn_{fp}_{r["occurrence"]}','Fingerprint/ID mismatch')
    if r['bank_transaction_id'] is not None:
        k=(r['account_id'],r['bank_transaction_id']); check(k not in bankids,'Repeated bank ID'); bankids.add(k)
    if r['category_id'] is not None: check(cat[r['category_id']]==(r['group_id'],r['expense_type']),'Category mismatch')
    for ref in r['source_refs']:
        check(ref['source_id'] in sources and sources[ref['source_id']]['account_id']==r['account_id'],'Invalid source reference'); k=(ref['source_id'],ref['row'],ref['page']); check(k not in refs,'Repeated source row'); refs.add(k)
def summarize(rs):
    o=dict.fromkeys(['row_count','posted_purchase_minor','posted_refund_minor','posted_personal_minor','posted_business_minor','posted_unallocated_minor','posted_net_expense_minor','pending_net_expense_minor','non_spending_net_minor','review_count','reconciliation_difference_minor'],0)
    o['row_count']=len(rs)
    for r in rs:
        a=r['amount_minor']; k=r['transaction_type']; o['review_count']+=int(r['review_required'])
        if k not in ('purchase','refund'): o['non_spending_net_minor']+=a; continue
        if r['status']=='pending': o['pending_net_expense_minor']+=a; continue
        o['posted_purchase_minor' if k=='purchase' else 'posted_refund_minor']+=a; o['posted_net_expense_minor']+=a
        o['posted_'+{'personal':'personal','business':'business'}.get(r['expense_type'],'unallocated')+'_minor']+=a
    o['reconciliation_difference_minor']=sum(r['amount_minor'] for r in rs)-o['posted_net_expense_minor']-o['pending_net_expense_minor']-o['non_spending_net_minor']; return o
rec=data['reconciliation']; check(rec['overall']==summarize(rows),'Overall reconciliation mismatch'); check(rec['by_month']=={m:summarize([r for r in rows if r['transaction_date'][:7]==m]) for m in sorted({r['transaction_date'][:7] for r in rows})},'Monthly reconciliation mismatch'); check(rec['by_source']=={s:summarize([r for r in rows if r['source_refs'][0]['source_id']==s]) for s in sources},'Source reconciliation mismatch')
print('PASS: JSON schema, references, IDs and aggregate reconciliation.'); print(json.dumps(rec['overall'],indent=2)); print('Review flags:',sum(r['review_required'] for r in rows)); print('Unknown transaction types:',sum(r['transaction_type']=='unknown' for r in rows)); print('Source completeness and merchant purpose require external review.')
