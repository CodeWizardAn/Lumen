import { Buddies } from "@/components/buddies/buddies";
import { Demo } from "@/components/demo/demo";
import { Download } from "@/components/download/download";
import { Footer } from "@/components/footer";
import { Hero } from "@/components/hero";
import { Privacy } from "@/components/privacy/privacy";
import { Shift } from "@/components/shift/shift";
import { Watch } from "@/components/watch/watch";
import { What } from "@/components/what/what";

export default function Home() {
  return (
    <main>
      <Hero />
      <Watch />
      <Shift />
      <Demo />
      <What />
      <Buddies />
      <Privacy />
      <Download />
      <Footer />
    </main>
  );
}
