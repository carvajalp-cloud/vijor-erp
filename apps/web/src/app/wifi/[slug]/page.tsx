import { GuidePage, guideMetadata, guideParams } from "@/components/guide-page";

type Props = { params: Promise<{ slug: string }> };

export const dynamicParams = false;
export const generateStaticParams = () => guideParams("wifi");
export const generateMetadata = ({ params }: Props) => guideMetadata("wifi", params);

export default function Page({ params }: Props) {
  return <GuidePage section="wifi" params={params} />;
}
