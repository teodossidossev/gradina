import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { App } from './app';

@Component({ selector: 'app-test-page', template: 'Страница за проба' })
class TestPage {}

describe('App', () => {
  it('shows the page of the address as the main part of the site', async () => {
    TestBed.configureTestingModule({
      providers: [provideRouter([{ path: '', component: TestPage }])],
    });
    const fixture = TestBed.createComponent(App);
    await TestBed.inject(Router).navigateByUrl('/');
    await fixture.whenStable();
    const site = fixture.nativeElement as HTMLElement;
    expect(site.querySelector('main')?.textContent).toContain('Страница за проба');
  });
});
