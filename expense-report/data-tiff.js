// 报销单 · TIFF 多伦多电影节 —— 境外行程花销，随发随记
// 外币：amount 填折算后的人民币，原币金额和汇率写进 remark（如「CAD 45.00 @4.95」）
const reportInfo = {
  reportTitle: "报销单 · TIFF 多伦多电影节",
  company: "廿一影视文化传播（上海）有限公司",
  submitter: "水素",
  project: "《竹林遗录》",
  department: "",
  period: "TIFF（多伦多电影节）",
  reportDate: "",
  loan: 0,
};

const categoryOptions = [
  "国际机票", "签证费", "保险", "住宿费", "境外市内交通", "餐费",
  "电影节报名费", "展会/活动费", "宣传物料", "业务招待费",
  "通讯费（境外流量）", "办公用品", "快递费", "其他",
];

const expenseItems = [
  {
    id: 1,
    category: "国际机票",
    description: "色珍 拉萨-北京 机票（赴多伦多行程国内衔接段）",
    date: "2026-09-05",
    amount: 2418,
    voucherType: "none",
    invoiceFile: "",
    invoiceFiles: [],
    invoiceCategory: "",
    invoiceAmount: "",
    tpiaoIds: [],
    remark: "[色珍] 国内段，人民币直付",
  },
  {
    id: 2,
    category: "国际机票",
    description: "水素 北京-多伦多 机票",
    date: "2026-09-05",
    amount: 10625,
    voucherType: "none",
    invoiceFile: "",
    invoiceFiles: [],
    invoiceCategory: "",
    invoiceAmount: "",
    tpiaoIds: [],
    remark: "[水素] 人民币直付",
  },
  {
    id: 3,
    category: "住宿费",
    description: "Airbnb 多伦多住宿 9/9-9/12（3晚）",
    date: "2026-09-09",
    amount: 5123.43,
    voucherType: "none",
    invoiceFile: "",
    invoiceFiles: [],
    invoiceCategory: "",
    invoiceAmount: "",
    tpiaoIds: [],
    remark: "[水素] Airbnb，USD 760.66 @6.7355（人民币结算，汇率取 2026-09-05 er-api 牌价折算，实际结算额出来后可更正）",
  },
  {
    id: 4,
    category: "住宿费",
    description: "Airbnb 多伦多住宿 9/12-9/18（6晚）",
    date: "2026-09-12",
    amount: 24331.52,
    voucherType: "none",
    invoiceFile: "",
    invoiceFiles: [],
    invoiceCategory: "",
    invoiceAmount: "",
    tpiaoIds: [],
    remark: "[水素] Airbnb，USD 3612.43 @6.7355（人民币结算，汇率取 2026-09-05 er-api 牌价折算，实际结算额出来后可更正）",
  },
];

const tpiaoList = [];
