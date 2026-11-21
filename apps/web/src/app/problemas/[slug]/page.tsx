import { GuidePage, guideMetadata, guideParams } from "@/components/guide-page";

type Props = { params: Promise<{ slug: string }> };

export const dynamicParams = false;
export const generateStaticParams = () => guideParams("problemas");
export const generateMetadata = ({ params }: Props) => guideMetadata("problemas", params);

export default function Page({ params }: Props) {
  return <GuidePage section="problemas" params={params} />;
}
