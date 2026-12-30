import { sendForReview } from "../worker/training/review-webhook.mjs";

if(process.argv[2]!=="--send-sample") {
  throw Error("Use --send-sample to send one fictional call to the configured Grok routine.");
}
const result=await sendForReview({
  REVIEW_WEBHOOK_URL:process.env.REVIEW_WEBHOOK_URL,
  REVIEW_WEBHOOK_SECRET:process.env.REVIEW_WEBHOOK_SECRET,
  POST_CALL_REVIEW:"true",REVIEW_WEBHOOK_ENABLED:"true"
},{
  channel:"voice",turnCount:1,outcome:"unanswered",
  transcript:[
    {role:"cookie",text:"Hello, this is Iverson Cookies. How may I help you?"},
    {role:"caller",text:"Do you sell cookie cakes for graduation parties?"},
    {role:"cookie",text:"My most popular flavors are chocolate chip and snickerdoodles."}
  ]
});
console.log(result.delivery,result.reason,result.reviewId ?? "");
if(result.delivery!=="accepted") process.exitCode=1;
