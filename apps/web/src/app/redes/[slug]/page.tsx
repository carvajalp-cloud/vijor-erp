import { GuidePage, guideMetadata, guideParams } from "@/components/guide-page";

type Props = { params: Promise<{ slug: string }> };

export const dynamicParams = false;
export const generateStaticParams = () => guideParams("redes");
export const generateMetadata = ({ params }: Props) => guideMetadata("redes", params);

export default function Page({ params }: Props) {
  return <GuidePage section="redes" params={params} />;
}
