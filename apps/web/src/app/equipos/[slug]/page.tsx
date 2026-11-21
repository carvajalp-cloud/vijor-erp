import { GuidePage, guideMetadata, guideParams } from "@/components/guide-page";

type Props = { params: Promise<{ slug: string }> };

export const dynamicParams = false;
export const generateStaticParams = () => guideParams("equipos");
export const generateMetadata = ({ params }: Props) => guideMetadata("equipos", params);

export default function Page({ params }: Props) {
  return <GuidePage section="equipos" params={params} />;
}
