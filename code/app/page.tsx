import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth/guards";

export default async function Home() {
  const user = await getSessionUser();
  redirect(user ? "/dashboard" : "/sign-in");
}
