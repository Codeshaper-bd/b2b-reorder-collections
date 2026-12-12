import { data, useActionData, useLoaderData } from "react-router";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import db from "../db.server";
import { checkSandboxReminderLink } from "../modules/reorder/reminder.server";

const linkHeaders = {"Cache-Control":"no-store", "Referrer-Policy":"no-referrer", "X-Robots-Tag":"noindex"};

export const headers = () => linkHeaders;

export async function loader({request,params}: LoaderFunctionArgs) {
  const purpose = params.purpose;
  const token = new URL(request.url).searchParams.get("token") ?? "";
  if ((purpose !== "review" && purpose !== "opt-out") ||
      !await checkSandboxReminderLink(db,token,purpose)) throw new Response("Link unavailable",{status:404,headers:linkHeaders});
  return data({purpose,token:purpose==="opt-out"?token:""},{headers:linkHeaders});
}

export async function action({request,params}: ActionFunctionArgs) {
  if (request.method!=="POST" || params.purpose!=="opt-out") throw new Response("Link unavailable",{status:404,headers:linkHeaders});
  const token = new URL(request.url).searchParams.get("token");
  if (typeof token!=="string" || !await checkSandboxReminderLink(db,token,"opt-out",true)) {
    throw new Response("Link unavailable",{status:404,headers:linkHeaders});
  }
  return data({disabled:true},{headers:linkHeaders});
}

export default function ReminderLink() {
  const {purpose,token}=useLoaderData<typeof loader>();
  const result=useActionData<typeof action>();
  return <main>
    <h1>Sandbox reorder reminder</h1>
    {result?.disabled ? <p>Sandbox reminders are disabled for this location.</p> :
      purpose==="opt-out" ? <form method="post" action={`?token=${encodeURIComponent(token)}`}>
        <button type="submit">Disable sandbox reminders</button>
      </form> : <p>This preview confirms that the signed sandbox review link is valid.</p>}
  </main>;
}
