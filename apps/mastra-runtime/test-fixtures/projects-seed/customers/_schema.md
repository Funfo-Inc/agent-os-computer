---
type: Collection
title: 顧客
row_type: Customer
columns:
  - {name: customer_id, type: text, description: "顧客ID(CUST-XXXX 形式)"}
  - {name: tier, type: select, options: [enterprise, standard, trial]}
  - {name: mrr, type: number, description: "月額料金(円)"}
  - {name: owner, type: select, options: [sato, hanada, tajima]}
  - {name: contact_email, type: text}
  - {name: joined, type: date}
---

# 顧客テーブル

つばめ商会の取引先(顧客)の一覧です。1ファイルが1社に対応し、frontmatter が列、本文がメモ欄になります。
新規の行を追加する手順は[オンボーディング手順](../pages/onboarding.md)を参照してください。
