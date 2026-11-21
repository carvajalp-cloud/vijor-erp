import { GuidePage, guideMetadata, guideParams } from "@/components/guide-page";

type Props = { params: Promise<{ slug: string }> };

export const dynamicParams = false;
export const generateStaticParams = () => guideParams("microsoft");
export const generateMetadata = ({ params }: Props) => guideMetadata("microsoft", params);

export default function Page({ params }: Props) {
  return <GuidePage section="microsoft" params={params} />;
}
