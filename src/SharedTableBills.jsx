import React from 'react';
import {Plus,ReceiptText,ArrowRight} from 'lucide-react';
import {Modal,money} from './ui.jsx';
import './shared-table-bills.css';
export default function SharedTableBills({table,orders,onOpen,onNew,onClose,canCreate=true}){
 return <Modal title={`${table.name} · separate bills`} onClose={onClose}><div className="shared-table-bills"><p>{table.seats} seats · {orders.length} open {orders.length===1?'bill':'bills'}. Select the correct group below. Starting a new bill does not add items to another group's bill.</p><div className="shared-table-bill-list">{orders.map(order=><button className="shared-table-bill" key={order.id} aria-label={`Open bill ${order.number}`} onClick={()=>onOpen(order)}><ReceiptText size={20}/><span><strong>{order.number}</strong><small>{order.customerName||'Group identified by bill number'}</small></span><b>{money(order.totalPaise)}</b><ArrowRight size={16}/></button>)}</div>{canCreate&&<button className="button primary" onClick={()=>onNew(table)}><Plus size={17}/>New separate bill</button>}<p className="inline-note">Each bill has its own items, kitchen tickets, discounts and payment. The table stays occupied until every open bill is settled or cancelled.</p></div></Modal>;
}
