import { isImageKey, mediaUrl } from '../lib/catalog/media-store.ts';
import { compareCatalogEntries, isCategory, isProduct, isRecord } from '../lib/catalog/types.ts';
import type { Category, Product } from '../lib/catalog/types.ts';
import { adminRequest, describeAdminError } from './catalog-admin-http.ts';
import { connectTabs } from './catalog-tabs.ts';
import { convertToWebp } from './catalog-webp.ts';

type Table = 'products' | 'categories';

interface PendingDelete {
  table: Table;
  id: string;
  trigger: HTMLButtonElement;
  neighborId?: string;
}

function required<T extends HTMLElement>(root: ParentNode, selector: string, type: new () => T): T {
  const element = root.querySelector(selector);
  if (element instanceof type) return element;
  throw new Error('管理頁缺少必要的表單元件。');
}

function upsert<T extends Category | Product>(entries: T[], saved: T): T[] {
  return [...entries.filter((entry) => entry.id !== saved.id), saved].sort(compareCatalogEntries);
}

function disableFieldset(form: HTMLFormElement, disabled: boolean): void {
  required(form, 'fieldset', HTMLFieldSetElement).disabled = disabled;
}

function firstInvalid(form: HTMLFormElement) {
  return Array.from(form.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>('input:not([type="file"]), select, textarea'))
    .find((field) => !field.validity.valid || (field.required && !field.value.trim()));
}

function listAction(label: string, name: string, action: string): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  button.setAttribute('aria-label', label + ' ' + name);
  button.dataset.action = action;
  return button;
}

export function mountCatalogAdmin(root: HTMLElement): void {
  const data: unknown = JSON.parse(root.dataset.catalog ?? '{}');
  if (!isRecord(data) || !Array.isArray(data.categories) || !data.categories.every(isCategory)
    || !Array.isArray(data.products) || !data.products.every(isProduct)) return;
  let categories: Category[] = data.categories;
  let products: Product[] = data.products;
  let productId: string | undefined;
  let categoryId: string | undefined;
  let busy = false;
  let pendingDelete: PendingDelete | undefined;
  let toastTimeout: number | undefined;

  const productForm = required(root, '[data-product-form]', HTMLFormElement);
  const categoryForm = required(root, '[data-category-form]', HTMLFormElement);
  const title = required(productForm, '#product-title', HTMLInputElement);
  const category = required(productForm, '#product-category', HTMLSelectElement);
  const description = required(productForm, '#product-description', HTMLTextAreaElement);
  const productOrder = required(productForm, '#product-order', HTMLInputElement);
  const active = required(productForm, '#product-active', HTMLInputElement);
  const categoryName = required(categoryForm, '#category-name', HTMLInputElement);
  const categoryOrder = required(categoryForm, '#category-order', HTMLInputElement);
  const productError = required(productForm, '[data-product-error]', HTMLElement);
  const categoryError = required(categoryForm, '[data-category-error]', HTMLElement);

  const imageFigure = required(root, '[data-image-figure]', HTMLElement);
  const imagePreview = required(root, '[data-image-preview]', HTMLImageElement);
  const imageCaption = required(root, '[data-image-caption]', HTMLElement);
  const imageError = required(root, '[data-image-error]', HTMLElement);
  const chooseLibrary = required(root, '[data-image-choose="library"]', HTMLButtonElement);
  const revertImage = required(root, '[data-image-revert]', HTMLButtonElement);
  let originalImage: string | undefined;
  let pendingImage: Blob | undefined;
  let uploadedImage: string | undefined;
  let imageUrl: string | undefined;
  let imageRevision = 0;
  let imageState: 'idle' | 'converting' | 'failed' = 'idle';

  const dialog = required(root, '[data-delete-dialog]', HTMLDialogElement);
  const deleteDetails = required(dialog, '[data-delete-details]', HTMLElement);
  const deleteError = required(dialog, '[data-delete-error]', HTMLElement);
  const deleteConfirm = required(dialog, '[data-delete-confirm]', HTMLButtonElement);
  const deleteCancel = required(dialog, '[data-delete-cancel]', HTMLButtonElement);
  const toast = required(document, '[data-admin-toast]', HTMLElement);

  const lists = {
    products: required(root, '[data-products-list]', HTMLUListElement),
    categories: required(root, '[data-categories-list]', HTMLUListElement),
  };
  connectTabs(required(root, '[data-admin-tabs]', HTMLElement));

  function notify(message: string): void {
    window.clearTimeout(toastTimeout);
    toast.textContent = message;
    toastTimeout = window.setTimeout(() => { toast.textContent = ''; }, 4000);
  }

  function updateCategoryOptions(): void {
    const selection = category.value;
    category.replaceChildren(new Option('請選擇分類', ''),
      ...categories.map((item) => new Option(item.name, item.id)));
    if (categories.some((item) => item.id === selection)) category.value = selection;
    const hint = productForm.querySelector<HTMLElement>('[data-no-categories]');
    if (hint) hint.hidden = categories.length > 0;
  }

  function renderList(table: Table): void {
    const entries = table === 'products' ? products : categories;
    required(root, '[data-' + table + '-empty]', HTMLElement).hidden = entries.length > 0;
    lists[table].replaceChildren(...entries.map((entry) => {
      const row = document.createElement('li');
      row.dataset.id = entry.id;
      const name = 'title' in entry ? entry.title : entry.name;
      const heading = document.createElement('h3');
      heading.textContent = name;
      const details = document.createElement('p');
      details.textContent = '排序 ' + entry.sort_order;
      const actions = document.createElement('div');
      actions.className = 'button-row';
      actions.append(listAction('編輯', name, 'edit'));
      if ('is_active' in entry) {
        const categoryName = categories.find((item) => item.id === entry.category_id)?.name ?? '未分類';
        details.textContent = (entry.is_active ? '已上架' : '已下架') + ' · ' + categoryName + ' · ' + details.textContent;
        actions.append(listAction(entry.is_active ? '下架' : '上架', name, 'toggle'));
      }
      actions.append(listAction('刪除', name, 'delete'));
      row.append(heading, details, actions);
      return row;
    }));
  }

  function setPreview(src?: string, caption = ''): void {
    if (imageUrl) URL.revokeObjectURL(imageUrl);
    imageUrl = undefined;
    imageFigure.hidden = src === undefined;
    if (src) imagePreview.src = src;
    else imagePreview.removeAttribute('src');
    imageCaption.textContent = caption;
  }

  function restoreImage(): void {
    imageRevision++;
    pendingImage = undefined;
    uploadedImage = undefined;
    imageState = 'idle';
    imageError.textContent = '';
    revertImage.hidden = true;
    setPreview(originalImage ? mediaUrl(originalImage) : undefined);
  }

  function configureForm(form: HTMLFormElement, name: 'product' | 'category', label: string, editing: boolean): void {
    required(form, '[data-' + name + '-form-heading]', HTMLElement).textContent = editing ? '編輯' + label : '新增' + label;
    required(form, '[data-' + name + '-submit]', HTMLButtonElement).textContent = editing ? '儲存' + label : '新增' + label;
    required(form, '[data-' + name + '-reset]', HTMLButtonElement).hidden = !editing;
  }

  function editProduct(product?: Product): void {
    productForm.reset();
    productForm.querySelectorAll('[aria-invalid]').forEach((field) => field.removeAttribute('aria-invalid'));
    productId = product?.id;
    originalImage = product?.image_key;
    restoreImage();
    productError.textContent = '';
    if (product) {
      title.value = product.title;
      category.value = product.category_id;
      description.value = product.description;
      productOrder.value = String(product.sort_order);
      active.checked = product.is_active;
    }
    configureForm(productForm, 'product', '商品', Boolean(product));
    title.focus();
  }

  function editCategory(entry?: Category): void {
    categoryForm.reset();
    categoryForm.querySelectorAll('[aria-invalid]').forEach((field) => field.removeAttribute('aria-invalid'));
    categoryId = entry?.id;
    categoryError.textContent = '';
    if (entry) {
      categoryName.value = entry.name;
      categoryOrder.value = String(entry.sort_order);
    }
    configureForm(categoryForm, 'category', '分類', Boolean(entry));
    categoryName.focus();
  }

  for (const source of ['library', 'camera']) {
    const input = required(root, '[data-image-file="' + source + '"]', HTMLInputElement);
    const choose = required(root, '[data-image-choose="' + source + '"]', HTMLButtonElement);
    choose.addEventListener('click', () => { input.click(); });
    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      input.value = '';
      if (!file) return;
      const revision = ++imageRevision;
      pendingImage = undefined;
      uploadedImage = undefined;
      revertImage.hidden = !originalImage;
      imageError.textContent = '';
      imageCaption.textContent = '正在轉換圖片…';
      imageState = 'converting';
      try {
        const blob = await convertToWebp(file);
        if (revision !== imageRevision) return;
        pendingImage = blob;
        imageState = 'idle';
        const convertedUrl = URL.createObjectURL(blob);
        setPreview(convertedUrl, 'WebP · ' + Math.ceil(blob.size / 1024) + ' KiB');
        imageUrl = convertedUrl;
      } catch (error) {
        if (revision !== imageRevision) return;
        imageState = 'failed';
        imageCaption.textContent = '';
        imageError.textContent = describeAdminError(error) + ' 請重新選圖或拍照。';
        choose.focus();
      }
    });
  }
  revertImage.addEventListener('click', () => {
    restoreImage();
    chooseLibrary.focus();
  });

  for (const form of [productForm, categoryForm]) {
    form.addEventListener('input', (event) => {
      if (event.target instanceof HTMLElement) event.target.removeAttribute('aria-invalid');
    });
  }

  required(productForm, '[data-product-reset]', HTMLButtonElement).addEventListener('click', () => { editProduct(); });
  required(categoryForm, '[data-category-reset]', HTMLButtonElement).addEventListener('click', () => { editCategory(); });

  productForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy) return;
    productError.textContent = '';
    const invalid = firstInvalid(productForm);
    if (invalid) {
      productError.textContent = invalid.validity.valid ? '請輸入必填欄位。' : invalid.validationMessage;
      invalid.setAttribute('aria-invalid', 'true');
      invalid.focus();
      return;
    }
    if (imageState !== 'idle' || (!pendingImage && !originalImage)) {
      if (imageState !== 'failed') {
        imageError.textContent = imageState === 'converting' ? '請等候圖片轉檔完成。' : '請先選圖或拍照。';
      }
      chooseLibrary.focus();
      return;
    }

    busy = true;
    disableFieldset(productForm, true);
    let imageFailed = false;
    try {
      if (pendingImage && !uploadedImage) {
        try {
          const form = new FormData();
          form.set('file', pendingImage, 'catalog.webp');
          const media = await adminRequest('upload', 'POST', form);
          if (!isRecord(media) || !isImageKey(media.imageKey)) throw new Error('無法取得上傳的圖片。');
          uploadedImage = media.imageKey;
        } catch (error) {
          imageFailed = true;
          throw error;
        }
      }
      const saved = await adminRequest('products', productId ? 'PATCH' : 'POST', {
        id: productId,
        title: title.value,
        category_id: category.value,
        description: description.value,
        sort_order: productOrder.valueAsNumber,
        is_active: active.checked,
        image_key: uploadedImage ?? originalImage,
      });
      if (!isProduct(saved)) throw new Error('無法取得儲存的商品資料。');
      products = upsert(products, saved);
      renderList('products');
      disableFieldset(productForm, false);
      editProduct();
      notify('已儲存商品。');
    } catch (error) {
      disableFieldset(productForm, false);
      if (imageFailed) {
        imageError.textContent = describeAdminError(error);
        chooseLibrary.focus();
      } else {
        productError.textContent = describeAdminError(error);
        title.focus();
      }
    } finally {
      disableFieldset(productForm, false);
      busy = false;
    }
  });

  categoryForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy) return;
    categoryError.textContent = '';
    const invalid = firstInvalid(categoryForm);
    if (invalid) {
      categoryError.textContent = invalid.validity.valid ? '請輸入必填欄位。' : invalid.validationMessage;
      invalid.setAttribute('aria-invalid', 'true');
      invalid.focus();
      return;
    }

    busy = true;
    disableFieldset(categoryForm, true);
    try {
      const saved = await adminRequest('categories', categoryId ? 'PATCH' : 'POST', {
        id: categoryId, name: categoryName.value, sort_order: categoryOrder.valueAsNumber,
      });
      if (!isCategory(saved)) throw new Error('無法取得儲存的分類資料。');
      categories = upsert(categories, saved);
      renderList('categories');
      renderList('products');
      updateCategoryOptions();
      disableFieldset(categoryForm, false);
      editCategory();
      notify('已儲存分類。');
    } catch (error) {
      disableFieldset(categoryForm, false);
      categoryError.textContent = describeAdminError(error);
      categoryName.focus();
    } finally {
      disableFieldset(categoryForm, false);
      busy = false;
    }
  });

  function focusAction(table: Table, id: string | undefined, action: string): void {
    const row = Array.from(lists[table].children).find((element) => element instanceof HTMLElement && element.dataset.id === id);
    const target = row?.querySelector<HTMLButtonElement>('[data-action="' + action + '"]')
      ?? required(root, '[data-' + table + '-heading]', HTMLElement);
    target.focus();
  }

  async function toggleProduct(product: Product, trigger: HTMLButtonElement): Promise<void> {
    busy = true;
    trigger.disabled = true;
    try {
      const saved = await adminRequest('products', 'PATCH', { id: product.id, is_active: !product.is_active });
      if (!isProduct(saved)) throw new Error('無法取得更新的商品資料。');
      products = upsert(products, saved);
      if (productId === saved.id) active.checked = saved.is_active;
      renderList('products');
      focusAction('products', saved.id, 'toggle');
      notify(saved.is_active ? '商品已上架。' : '商品已下架。');
    } catch (error) {
      notify(describeAdminError(error));
      trigger.disabled = false;
      trigger.focus();
    } finally {
      busy = false;
    }
  }

  for (const table of ['products', 'categories'] satisfies Table[]) {
    lists[table].addEventListener('click', (event) => {
      if (busy || !(event.target instanceof Element)) return;
      const trigger = event.target.closest('button');
      const row = trigger?.closest('li');
      if (!trigger || !row) return;
      const id = row.dataset.id;
      const product = table === 'products' ? products.find((item) => item.id === id) : undefined;
      const entry = table === 'categories' ? categories.find((item) => item.id === id) : undefined;
      if (!id || (!product && !entry)) return;

      if (trigger.dataset.action === 'edit') {
        if (product) editProduct(product);
        if (entry) editCategory(entry);
      } else if (trigger.dataset.action === 'toggle' && product) {
        void toggleProduct(product, trigger);
      } else if (trigger.dataset.action === 'delete') {
        const neighbor = row.nextElementSibling ?? row.previousElementSibling;
        pendingDelete = { table, id, trigger, neighborId: neighbor instanceof HTMLElement ? neighbor.dataset.id : undefined };
        deleteDetails.textContent = '確定要刪除「' + (product?.title ?? entry?.name ?? '') + '」？';
        deleteError.textContent = '';
        dialog.showModal();
        deleteCancel.focus();
      }
    });
  }

  dialog.addEventListener('cancel', (event) => {
    if (busy) event.preventDefault();
  });
  dialog.addEventListener('close', () => {
    const closed = pendingDelete;
    pendingDelete = undefined;
    if (!closed) return;
    if (closed.trigger.isConnected) closed.trigger.focus();
    else focusAction(closed.table, closed.neighborId, 'delete');
  });

  deleteConfirm.addEventListener('click', async () => {
    if (!pendingDelete || busy) return;
    const { table, id } = pendingDelete;
    busy = true;
    deleteConfirm.disabled = true;
    deleteCancel.disabled = true;
    deleteError.textContent = '';
    try {
      await adminRequest(table, 'DELETE', { id });
      if (table === 'products') {
        products = products.filter((product) => product.id !== id);
        if (id === productId) editProduct();
      } else {
        categories = categories.filter((entry) => entry.id !== id);
        if (id === categoryId) editCategory();
        updateCategoryOptions();
      }
      renderList(table);
      dialog.close();
      notify('已刪除。');
    } catch (error) {
      deleteError.textContent = describeAdminError(error);
      deleteConfirm.disabled = false;
      deleteConfirm.focus();
    } finally {
      deleteConfirm.disabled = false;
      deleteCancel.disabled = false;
      busy = false;
    }
  });

  renderList('products');
  renderList('categories');
}
