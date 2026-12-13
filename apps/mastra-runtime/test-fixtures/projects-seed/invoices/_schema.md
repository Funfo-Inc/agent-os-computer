---
type: Collection
title: 請求書
row_type: Invoice
columns:
  - {name: invoice_id, type: text, description: "請求書番号(INV-YYYY-NNNN 形式)"}
  - {name: customer, type: relation, target: ../customers/_schema.md}
  - {name: amount, type: number, description: "税込金額(円)"}
  - {name: tax_rate, type: select, options: ["10%", "8%"]}
  - {name: issued, type: date}
  - {name: due, type: date}
  - {name: status, type: select, options: [draft, unpaid, paid, overdue]}
---

# 請求書テーブル

発行済み請求書の一覧です。発行と入金確認の手順は[請求と支払い](../pages/billing.md)を参照してください。
