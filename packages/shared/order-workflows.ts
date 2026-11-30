// Read-only customer workflow configuration copied from Laravel; M5 owns mutations.
export const orderWorkflows = {
  "stages": {
    "received": {
      "label": "Order created",
      "action": "Create order",
      "help": "The order is recorded and linked to the customer.",
      "auto": true
    },
    "measurements": {
      "label": "Measurements confirmed",
      "action": "Confirm measurements",
      "help": "Moves on its own when the customer’s fitting is linked to the order.",
      "auto": true
    },
    "design": {
      "label": "Design & quotation approved",
      "action": "Record design approval",
      "help": "Moves on its own when the front desk sends the order to production.",
      "auto": true
    },
    "assessment": {
      "label": "Assessment done",
      "action": "Record assessment",
      "help": "Moves on its own when the front desk sends the order to production.",
      "auto": true
    },
    "in_production": {
      "label": "In production",
      "action": "Start production",
      "help": "The production manager assigns a tailor and inspects the finished work.",
      "auto": true
    },
    "production_done": {
      "label": "Production done",
      "action": "Mark production done",
      "help": "The garment is made and has passed the production manager’s inspection."
    },
    "packaged": {
      "label": "Packaged",
      "action": "Mark packaged",
      "help": "Every garment is checked and packed for handover."
    },
    "ready_collection": {
      "label": "Ready for collection",
      "action": "Mark ready for collection",
      "help": "The packaged order is at the agreed collection point."
    },
    "collected": {
      "label": "Collected",
      "action": "Confirm collection",
      "help": "Record who collected the order and any handover notes.",
      "terminal": true,
      "note_required": true
    },
    "out_for_delivery": {
      "label": "Out for delivery",
      "action": "Mark out for delivery",
      "help": "The parcel is on its way to the customer."
    },
    "delivered": {
      "label": "Delivered",
      "action": "Confirm delivery",
      "help": "Record the recipient and delivery confirmation.",
      "terminal": true,
      "note_required": true
    }
  },
  "preparation": {
    "Ready-to-Wear": [
      "received",
      "packaged"
    ],
    "Alterations": [
      "received",
      "assessment",
      "in_production",
      "production_done",
      "packaged"
    ],
    "Custom": [
      "received",
      "measurements",
      "design",
      "in_production",
      "production_done",
      "packaged"
    ]
  },
  "production": {
    "Alterations": [
      "in_production",
      "production_done",
      "packaged"
    ],
    "Custom": [
      "in_production",
      "production_done",
      "packaged"
    ]
  },
  "production_customer_group": [
    "in_production",
    "production_done"
  ],
  "production_customer_step": {
    "label": "In production",
    "help": "Your garment is being made in the Atelier workroom."
  },
  "customer_notify": [
    "received",
    "in_production",
    "ready_collection",
    "out_for_delivery",
    "collected",
    "delivered"
  ],
  "handover": {
    "Collection": [
      "ready_collection",
      "collected"
    ],
    "Delivery": [
      "out_for_delivery",
      "delivered"
    ]
  },
  "customer_help": {
    "received": "The team has received your order and linked it to your account.",
    "measurements": "The team will confirm your measurements.",
    "design": "The design, fabric and quotation are agreed with the Atelier.",
    "assessment": "The team will confirm the adjustments you would like.",
    "packaged": "Your garments will be packed for collection or delivery.",
    "ready_collection": "We will let you know when your order is ready to collect.",
    "collected": "Collect your order at the agreed location. The team will confirm the handover.",
    "out_for_delivery": "Your delivery is coming today. The courier will bring it to the agreed delivery address.",
    "delivered": "Delivery will be confirmed once your parcel has been received."
  },
  "stores": {
    "atelier": {
      "name": "NY Atelier (bespoke atelier)",
      "address": "St Johns – Dome – Kwabenya – Brekusu Rd, Kwabenya, Accra",
      "plus_code": "MQG5+HF Kwabenya",
      "map": "https://maps.app.goo.gl/tbAMUUhrLmgotv3g6",
      "email": null
    },
    "rtw_store": {
      "name": "NY Atelier RTW store",
      "address": "Haatso, Accra",
      "plus_code": "MR97+3CM Haatso",
      "map": "https://maps.app.goo.gl/qrBRmeG3NzFX2pjn6",
      "email": null
    }
  }
} as const;
export const offerings = {"couture":"Couture Experience","bespoke":"Bespoke Tailor-Made Clothing","special-events":"Unique Idea Development for Special Events","consultancy":"Consultancy Services","fabric":"Custom Fabric Selection","wardrobe":"Wardrobe Revamping","accessories":"Personalized Accessories Design"} as const;
