# Plateora v0.2 shared implementation contract

Preserve existing API shapes and append fields. JSON + session cookie + X-CSRF-Token. Money integer paise; quantities integer thousandths (`quantityMilli`, 1000 = 1 unit). Dates use YYYY-MM-DD in Asia/Kolkata. Every list response scopes to an authorized outlet. Domain mutations use commandId where stock/money/order effects can repeat.

## Core additions
- user includes `permissions:{[module]:{read,write}}`, businessId. Roles owner/manager/cashier/waiter/chef. Owners have all rights within their restaurant; backend enforces configured rights.
- Modules: billing,kitchen,tables,menu,inventory,purchases,discounts,reports,expenses,staff,attendance,tasks,head_office,integrations,settings.
- Existing menu fields append code,taxBps,publishAt,archiveAt,channelPrices. Publish timestamps use ISO; archive preserves historical lines.
- POST /api/orders/:id/discount `{outletId,commandId,type:'percent'|'fixed',value,reason}` -> `{order}`; percent value is percentage (0..100), fixed value is paise; tax recalculated server-side. Paid order immutable.
- POST /api/orders/:id/pay accepts legacy method or payments:[{method,amountPaise}] summing to due for split payment. It does not process bank payments.
- POST /api/orders/:id/move `{outletId,commandId,tableId}` -> `{order}`; target must be free. POST /api/orders/:id/merge `{outletId,commandId,sourceOrderId}` -> `{order}`; preserve ticket snapshots and bill totals; no duplicate preparation.
- POST /api/kitchen/:ticketId/serve `{outletId,commandId}` -> `{ticket,order}`; kitchen ready required. Include readyAt,startedAt,servedAt timestamps and targetMinutes on tickets.
- GET /api/tables?outletId -> `{tables,reservations,areas}`. POST /api/tables and PATCH /api/tables/:id manage name,seats,area,state. POST /api/reservations `{outletId,tableId,customerName,partySize,startAt,endAt}` with overlap checks.

## Staff/rights
GET /api/staff?outletId -> `{users:[{id,name,email,role,active,outletIds,permissions}],modules:[{id,label}]}`.
POST /api/staff `{outletId,name,email,password,role,outletIds,permissions}`; PATCH /api/staff/:id updates same except optional password. Owner administration, no password hashes returned.

## Inventory/purchases
GET /api/inventory?outletId -> `{materials:[{id,name,unit,stockMilli,minimumMilli,unitCostPaise,stockValuePaise}],movements,recipes:[{menuItemId,ingredients:[{materialId,quantityMilli}]}],suppliers,purchaseOrders,summary}`.
POST /api/inventory/materials `{outletId,name,unit,minimumMilli,unitCostPaise,openingMilli}`.
POST /api/inventory/movements `{outletId,commandId,materialId,type:'purchase'|'wastage'|'adjustment',quantityMilli,costPaise,note}`; adjustment quantity can be signed.
POST /api/inventory/recipes `{outletId,menuItemId,ingredients:[{materialId,quantityMilli}]}`.
GET /api/purchases?outletId -> `{suppliers,purchases,purchaseOrders}`.
POST /api/suppliers `{outletId,name,phone,gstin}`.
POST /api/purchase-orders `{outletId,commandId,supplierId,reference,dueDate,items:[{materialId,quantityMilli,unitCostPaise,taxBps}]}`.
POST /api/purchase-orders/:id/receive `{outletId,commandId,paidPaise}` -> `{purchaseOrder}`; receive stock once and retain supplier payable.
Recipe deduction policy: exactly once on settlement; define insufficient stock and cancellation behavior; material movement ledger is authoritative. No automatic restoration merely because money refunded.

## Expenses/invoices
GET /api/expenses?outletId&from&to -> `{expenses:[{id,date,category,description,payee,amountPaise,taxPaise,paidPaise,status}],summary,categories}`.
POST /api/expenses `{outletId,commandId,date,category,description,payee,amountPaise,taxPaise,paidPaise}` -> `{expense}`. PATCH /api/expenses/:id edits with audit; DELETE voids with reason, preserves history.
GET /api/invoices?outletId -> `{invoices:[{id,number,customerName,date,dueDate,subtotalPaise,taxPaise,totalPaise,paidPaise,status,items}],summary}`.
POST /api/invoices `{outletId,commandId,customerName,date,dueDate,items:[{name,quantity,pricePaise,taxBps}]}` -> `{invoice}`.
POST /api/invoices/:id/payment `{outletId,commandId,amountPaise,method}` -> `{invoice}`; manual receipt record, cannot overpay.

## Analytics (root owns UI)
GET /api/analytics?outletId=(id|all)&from=YYYY-MM-DD&to=YYYY-MM-DD ->
`{from,to,summary:{grossSalesPaise,discountPaise,netSalesPaise,taxPaise,totalCollectedPaise,orders,avgBillPaise,purchasesPaise,expensesPaise,payablesPaise,receivablesPaise,cogsPaise,grossProfitPaise,operatingProfitPaise},daily:[{date,salesPaise,orders,expensesPaise,purchasesPaise}],channels:[{channel,salesPaise,orders}],outlets:[{id,name,salesPaise,orders,avgBillPaise}],timeSlots:[{slot,salesPaise,orders}],yearly:[{year,salesPaise,orders}],tax:[{month,rateBps,taxablePaise,taxPaise,salesPaise}],nonTaxablePaise,topItems,byPayment}`.
Compute from stored paid sales/recorded costs; no fake metrics. `all` only authorized outlets. Preserve original /api/reports. Tax summaries are working reports, not electronic filing. Historical tax/rate snapshots must be reliable before claiming tax-report correctness.

## Head office (root owns UI)
GET /api/head-office?outletId -> `{outlets,menu,channels:[{id,label,connected}]}`.
POST /api/head-office/publish `{outletId,commandId,targetOutletIds,itemIds,channels:[string]}` -> `{updated,queuedExternal}`. Copy selected catalog by stable code with per-outlet authorization; internal prices persist; external channels queue only and remain labelled unconnected.

## Delivery inbox (root owns UI)
GET /api/delivery?outletId -> `{orders:[{id,provider,externalId,customerName,status,totalPaise,items,createdAt,orderId}],connections:[{provider,mode:'simulation'|'unconfigured'}]}`.
POST /api/delivery/simulate `{outletId,commandId,provider:'swiggy'|'zomato'|'website'}` -> `{deliveryOrder}` creates inbox order awaiting acceptance.
POST /api/delivery/:id/status `{outletId,commandId,status:'accepted'|'rejected'|'ready'|'dispatched'|'delivered'}` -> `{deliveryOrder,order}`; accepted creates one actual kitchen order, ready requires prepared ticket states. Do not claim live provider connectivity.

## People/attendance
GET /api/team?outletId&date -> `{employees:[{id,name,department,jobTitle,monthlySalaryPaise,active}],shifts:[{id,name,startTime,endTime}],attendance:[{id,employeeId,date,clockIn,clockOut,breakMinutes,status}],leaves,summary}`.
POST /api/team/employees and PATCH /api/team/employees/:id fields outletId,name,department,jobTitle,monthlySalaryPaise,active.
POST /api/team/shifts `{outletId,name,startTime,endTime}`.
POST /api/team/attendance `{outletId,commandId,employeeId,action:'in'|'out'|'break-start'|'break-end'}`; validate chronology.
POST /api/team/leaves `{outletId,employeeId,from,to,reason}`; PATCH /api/team/leaves/:id approval status.
Attendance/leave records and salary amounts are stored; biometrics and statutory payroll filing are not connected.

## Tasks
GET /api/tasks?outletId -> `{tasks:[{id,title,description,kind:'task'|'issue',department,assigneeId,assigneeName,dueAt,status:'assigned'|'in_progress'|'done'|'verified',createdAt}],employees,summary,departments}`.
POST /api/tasks `{outletId,title,description,kind,department,assigneeId,dueAt}`; PATCH /api/tasks/:id for edits/status. Verification restricted to supervisor/owner rights. Task reports derive saved records.

## Parallel UI contract
Root creates `src/BusinessViews.jsx` exporting AnalyticsView,FinanceView,HeadOfficeView,DeliveryView; props `{data,api,onRefresh,onNotice}` (data bootstrap). Root owns business.css. Operational frontend imports and adds navigation alongside its own People/Inventory/Tasks/Tables/Staff components. Shared API helper accepts body object and handles CSRF/cookie as before. Every module uses meaningful loading/error/empty states, responsive layouts and real writes.
