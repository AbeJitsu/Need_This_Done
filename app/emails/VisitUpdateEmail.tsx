import { Body, Button, Container, Head, Heading, Html, Preview, Section, Text } from '@react-email/components';
import type { CSSProperties } from 'react';

export type VisitUpdateEmailProps = {
  title: string;
  preview: string;
  body: string;
  action?: { label: string; url: string };
  note?: string;
  test: boolean;
};

export default function VisitUpdateEmail({ title, preview, body, action, note, test }: VisitUpdateEmailProps) {
  return (
    <Html lang="en">
      <Head />
      <Preview>{test ? 'Test only. ' + preview : preview}</Preview>
      <Body style={page}>
        <Container style={container}>
          <Section style={section}>
            <Text style={brand}>CALMER Home Services</Text>
            <Heading as="h1" style={heading}>{title}</Heading>
            {test && <Text style={noteStyle}>Test only. No real appointment or payment.</Text>}
            <Text style={paragraph}>{body}</Text>
            {action && <Button href={action.url} style={button}>{action.label}</Button>}
            {note && <Text style={paragraph}>{note}</Text>}
          </Section>
        </Container>
      </Body>
    </Html>
  );
}

const page: CSSProperties = { margin: 0, padding: '16px', backgroundColor: '#f5f2e9', color: '#1d2b24', fontFamily: 'Arial, sans-serif' };
const container: CSSProperties = { maxWidth: '540px', backgroundColor: '#ffffff', border: '1px solid #d5ddd6', borderRadius: '10px', margin: '0 auto' };
const section: CSSProperties = { padding: '24px' };
const brand: CSSProperties = { fontSize: '15px', fontWeight: 'bold', color: '#275342', margin: '0 0 12px' };
const heading: CSSProperties = { fontSize: '27px', lineHeight: '34px', margin: '0 0 16px' };
const paragraph: CSSProperties = { fontSize: '16px', lineHeight: '24px', margin: '12px 0' };
const noteStyle: CSSProperties = { ...paragraph, color: '#46564d' };
const button: CSSProperties = { display: 'inline-block', boxSizing: 'border-box', backgroundColor: '#245442', color: '#ffffff', borderRadius: '8px', padding: '12px 18px', fontSize: '16px', lineHeight: '22px', fontWeight: 'bold', textDecoration: 'none' };
