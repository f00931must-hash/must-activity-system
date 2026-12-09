# 活動系統書籤版型回溯

日期：2026-12-09
備份分支：backup/before-bookmark-design-20261209
原始提交：d26daa6d8287bfe5e1fac927c5be7c9f810c68d3

回溯時，從備份提交還原 frontend/index.html、frontend/activity.html、frontend/feedback.html、admin/index.html；移除本次新增的 shared/css/bookmark-design.css 與 frontend/js/bookmark-navigation.js 引用。提交 main 後等 Pages 發布。請勿整庫覆蓋其他更新。

本次僅變更呈現層。前台書籤使用原狀態篩選切換報名列表與回饋列表；查詢仍用原查詢流程。後台保留全部選單、表單及操作。沒有修改 Firebase 設定、規則、報名/回饋儲存、附件上傳、權限或任何既有資料。備份為程式版本，不會複製或變更正式資料庫。
