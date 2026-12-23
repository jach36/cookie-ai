import VoicePractice from './VoicePractice'
import {getChatGPTUser,chatGPTSignInPath} from './chatgpt-auth'
import Counter from './Counter'
export const dynamic='force-dynamic'
export default async function Home(){
 const user=await getChatGPTUser()
 return <main><header><span>Iverson Cookies</span><small>PHONE DEMO</small></header><section><div className="cookie" aria-hidden="true">🍪</div><h1>Cookie Counter</h1>
 {user?<><Counter/><VoicePractice/></>:<><p>Sign in with the owner’s ChatGPT account to answer practice calls.</p><a href={chatGPTSignInPath('/')} target="_top">Sign in to the counter</a></>}</section><footer>Practice only · No orders, holds or payments</footer></main>
}
