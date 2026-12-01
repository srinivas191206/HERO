import React from 'react';
import { CityIncidentDetailClient } from '../../../../components/city/CityIncidentDetailClient';

export function generateStaticParams() {
  return [{ id: 'placeholder' }];
}

export default function CityIncidentDetailPage() {
  return <CityIncidentDetailClient />;
}
