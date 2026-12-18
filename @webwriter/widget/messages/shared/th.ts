import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "ยกเลิกแล้ว",
  notAllowed: "ยกเลิกแล้ว ไม่อนุญาตให้ทำสิ่งนี้ที่นี่อีกต่อไป",
  fileTooLarge: size => `ไฟล์ใหญ่เกินไป ขนาดสูงสุดคือ ${size}`,
} satisfies Catalog<SharedMessages>
